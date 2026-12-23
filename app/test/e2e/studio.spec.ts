import {
	checkPickerHover,
	controlAt,
	pointOf,
	openStudio,
	reloadStudio,
	enterStudio,
	equipmentMode,
	equipmentGroup,
	newItem,
	selectedItemDetails,
	openClipTool,
	openItemSection,
	currentCharacterAction,
	inspectStage,
	openAccount,
	pickItem,
	section,
	playbackPicker,
	selectPlaybackClip,
	creationPanel,
	DEMO_COUNT
} from './immersive-helpers.ts';
import {
	expect,
	test,
	type BrowserContext,
	type Locator,
	type Page,
	type TestInfo
} from '@playwright/test';
import { pixifulVersion, pixifulVersionDetails } from 'pixiful/version';
import { modelPicker } from './model-picker.ts';
import { mockStowDrawing, openItemDetails } from './stow-drawing.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzip, zip } from '../../src/lib/store/zip.ts';
import { projectEntries } from '../../src/lib/store/import.ts';
import { CURRENT_FORMAT, type DirectionName, type Manifest } from '../../src/lib/store/manifest.ts';
import { base64ToBytes, makeImg, type Img } from '../../src/lib/image/png.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { over } from '../../src/lib/compose/compose.ts';
import { baseHashOf, cellHash, DIRECTIONS, storedCellHashes } from '../../src/lib/rig/rig.ts';
import { sha256 } from '../../src/lib/image/hash.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { itemVariantVersionInput } from '../../src/lib/items/variations.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import type { EditAnimationV2, EditImagesV2, InpaintV3 } from '../../src/lib/pixellab/routes.ts';
import { CharacterApi } from '../fixtures/character-api.ts';
import {
	HAND_MARK,
	itemSheetCells,
	itemSheetLayout,
	itemSheetWindows
} from '../../src/lib/items/items.ts';
import { answer, FRAME, sheetCharacter } from '../fixtures/item-sheet.ts';
import './studio-thumbnails.ts';
import './dialog-dismissal.ts';

test.beforeEach(async ({ context }) => {
	await context.route('https://*.pixellab.ai/**', (route) => route.abort()); // stay offline by default; a test's own route overrides this
});

test('item extraction chooses an aligned Standing PNG through the file picker', async ({
	page
}) => {
	await openStudio(page, '/');
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	const editor = page.getByRole('dialog', { name: 'Extract Head', exact: true });
	async function choosePng(size: number) {
		const image = makeImg(size, size);
		image.data.set([100, 149, 237, 255], (size + 1) * 4);
		const buffer = Buffer.from(await encodePngBytes(image));
		await page.getByRole('button', { name: 'Import items', exact: true }).click();
		const extract = page.getByRole('menuitem', { name: 'Extract from dressed image…' });
		const [picker] = await Promise.all([page.waitForEvent('filechooser'), extract.click()]);
		await picker.setFiles({ name: 'south.png', mimeType: 'image/png', buffer });
	}
	await choosePng(32);
	await expect(
		page.getByRole('alert').filter({ hasText: '64 × 64 px Standing frame' })
	).toBeVisible();
	await expect(editor).toHaveCount(0);
	await choosePng(64);
	await expect(editor.getByRole('button', { name: 'Preview item', exact: true })).toBeVisible();
});

test.describe("What's new", () => {
	test.use({ serviceWorkers: 'block' });

	const previous = {
		version: '0.4.11',
		date: '2026-11-13',
		headline: { en: 'Dress the demo', de: 'Die Demo einkleiden' },
		features: 1,
		banner: false
	};
	const latest = {
		version: '0.4.12',
		date: '2026-11-27',
		headline: { en: 'A fresh look', de: 'Ein neuer Look' },
		features: 2,
		banner: true
	};
	const sha = 'a'.repeat(40);
	async function routeReleases(page: Page, entries: () => (typeof latest)[]) {
		const banner = await encodePngBytes({
			w: 2,
			h: 2,
			data: Uint8ClampedArray.from([
				194, 154, 94, 255, 26, 24, 22, 255, 26, 24, 22, 255, 194, 154, 94, 255
			])
		});
		const requested: string[] = [];
		await page.route('**/releases/**', async (route) => {
			const path = new URL(route.request().url()).pathname.split('/releases/')[1]!;
			requested.push(path);
			if (path === 'index.json') return route.fulfill({ json: { releases: entries() } });
			if (path === 'latest.json') {
				const [newest] = entries();
				return route.fulfill({
					json: newest
						? { version: newest.version, features: newest.features }
						: { version: null, features: 0 }
				});
			}
			// The shared default banner of releases without their own.
			if (path === 'banner.png')
				return route.fulfill({ body: Buffer.from(banner), contentType: 'image/png' });
			const [version, file] = path.split('/');
			const entry = [...entries(), latest, previous].find((release) => release.version === version);
			if (!entry) return route.fulfill({ status: 404 });
			if (file === 'banner.png' && entry.banner)
				return route.fulfill({ body: Buffer.from(banner), contentType: 'image/png' });
			if (file === 'changes.json')
				return route.fulfill({
					json: { total: 1, groups: [{ kind: 'new', items: [{ text: 'Add color ramps', sha }] }] }
				});
			if (file === 'notes.en.json' || file === 'notes.de.json') {
				const de = file === 'notes.de.json';
				return route.fulfill({
					json: {
						headline: de ? entry.headline.de : entry.headline.en,
						intro: de ? 'Färbe deine Ausrüstung um.' : 'Recolor your gear.',
						highlights: [
							{
								title: de ? 'Farbrampen' : 'Color ramps',
								text: de ? 'Ändere die Farben.' : 'Change the colors.'
							}
						],
						fixes: []
					}
				});
			}
			return route.fulfill({ status: 404 });
		});
		return requested;
	}
	const seen = (page: Page) => page.evaluate(() => localStorage.getItem('pixeldoll.seenRelease'));

	test('acknowledges the first visit and opens an unseen feature release once on return', async ({
		page
	}) => {
		let releases = [previous];
		const deployed = await page.request.get('/release.json');
		expect(deployed.ok()).toBe(true);
		const next = { ...latest, version: (await deployed.json()).version as string };
		const requests = await routeReleases(page, () => releases);
		await page.addInitScript(() => {
			localStorage.setItem('pixeldoll.tips', '["customize","new-character"]');
		});
		const sheet = page.getByRole('dialog', { name: "What's new" });
		await page.goto('/');
		await expect.poll(() => seen(page)).toBe(previous.version);
		await expect(sheet).toBeHidden();
		// Startup reads only the tiny latest.json: no release text or images until the window opens.
		expect(requests).toEqual(['latest.json']);

		releases = [next, previous];
		await page.reload();
		await expect(sheet.getByRole('heading', { name: 'A fresh look' })).toBeVisible();
		await expect.poll(() => seen(page)).toBe(next.version);
		await sheet.getByRole('button', { name: 'Close', exact: true }).click();

		const notes = `${next.version}/notes.en.json`;
		await page.reload();
		await expect.poll(() => requests.filter((path) => path === 'latest.json').length).toBe(3);
		expect(requests.filter((path) => path === 'index.json')).toHaveLength(1);
		await expect(sheet).toBeHidden();
		expect(requests.filter((path) => path === notes)).toHaveLength(1);
	});

	test('offers a dot for a fix-only release and opens lazy notes and commit links from About', async ({
		page
	}) => {
		const requests = await routeReleases(page, () => [{ ...latest, features: 0 }, previous]);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.addInitScript(() => {
			localStorage.setItem('pixeldoll.tips', '["customize","new-character"]');
			localStorage.setItem('pixeldoll.visited', '1');
			localStorage.setItem('pixeldoll.theme', 'light');
		});
		await page.goto('/');
		const more = page.getByRole('button', { name: 'More options', exact: true });
		await more.click();
		await page.getByRole('button', { name: /^Help/ }).click();
		const newsInHelp = page.getByRole('button', { name: "What's new Unread update" });
		await expect(newsInHelp).toBeVisible();
		expect(requests).toEqual(['latest.json']);
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'Settings…', exact: true }).click();
		const settings = page.getByRole('dialog', { name: 'Settings' });
		await settings.getByRole('button', { name: 'About', exact: true }).click();
		await settings.getByRole('button', { name: "What's new Unread update" }).click();
		const sheet = page.getByRole('dialog', { name: "What's new" });
		await expect(sheet.getByRole('heading', { name: 'A fresh look' })).toBeVisible();
		await expect(sheet.locator('img[alt=""]')).toHaveJSProperty('naturalWidth', 2);
		await expect.poll(() => seen(page)).toBe(latest.version);
		expect(requests).not.toContain(`${latest.version}/changes.json`);
		expect(requests).not.toContain(`${previous.version}/notes.en.json`);
		await sheet.getByText('All changes', { exact: true }).click();
		await expect(sheet.getByText('All changes (1)', { exact: true })).toBeVisible();
		const commit = sheet.getByRole('link', { name: 'Add color ramps' });
		await expect(commit).toHaveAttribute(
			'href',
			`https://github.com/Shilo/PixelDoll/commit/${sha}`
		);
		await expect(commit).toHaveAttribute('target', '_blank');
		await expect(commit).toHaveAttribute('rel', 'noopener noreferrer');
		await expect(sheet.getByRole('link', { name: 'See the full diff on GitHub' })).toHaveAttribute(
			'href',
			`https://github.com/Shilo/PixelDoll/compare/v${previous.version}...v${latest.version}`
		);
		await page.setViewportSize({ width: 844, height: 390 });
		await sheet.locator('summary').filter({ hasText: 'Dress the demo' }).click();
		await expect(sheet.getByRole('heading', { name: 'Dress the demo' })).toBeVisible();
		await expect(sheet.locator('img[alt=""]').nth(1)).toHaveJSProperty('naturalWidth', 2);
		expect(requests).toContain('banner.png');
		expect(requests).not.toContain(`${previous.version}/banner.png`);
		await sheet.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(settings.getByRole('button', { name: "What's new", exact: true })).toBeVisible();
	});
});

test('Audio settings start after a gesture and preserve independent levels and mutes', async ({
	page,
	baseURL
}) => {
	// Not about onboarding: the first-visit tips are already done.
	await page.addInitScript(() => {
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	const audioRequests: string[] = [];
	page.on('request', (request) => {
		if (/audioPlayback|studio-ambient-[^/]+\.flac/.test(request.url()))
			audioRequests.push(request.url());
	});
	await page.addInitScript(() => {
		const calls = {
			opened: 0,
			loops: 0,
			musicStarts: 0,
			musicStopTime: 0,
			failed: false,
			gainTargets: [] as number[]
		};
		Object.defineProperty(window, 'audioTestCalls', { value: calls });
		Object.defineProperty(window, 'AudioContext', {
			value: class extends EventTarget {
				state = 'suspended';
				currentTime = 0;
				constructor() {
					super();
					calls.opened++;
				}
				async resume() {
					this.state = 'running';
					this.dispatchEvent(new Event('statechange'));
				}
				async close() {
					this.state = 'closed';
				}
				createGain() {
					const noop = () => {};
					return {
						connect: noop,
						disconnect: noop,
						gain: {
							value: 0,
							setTargetAtTime: (level: number) => calls.gainTargets.push(level),
							setValueAtTime: noop,
							cancelScheduledValues: noop,
							linearRampToValueAtTime: noop
						}
					};
				}
				createBuffer(_channels: number, frames: number, rate: number) {
					return { duration: frames / rate, getChannelData: () => new Float32Array(frames) };
				}
				async decodeAudioData() {
					return this.createBuffer(1, 240, 24_000);
				}
				createBufferSource() {
					return {
						loop: false,
						onended: null as (() => void) | null,
						detune: { value: 0 },
						connect() {},
						disconnect() {},
						start() {
							if (!this.loop && document.body.hasAttribute('data-fail-audio')) {
								calls.failed = true;
								throw new DOMException('Synthetic audio start failure', 'NotSupportedError');
							}
							if (this.loop) {
								calls.loops++;
								calls.musicStarts++;
							}
						},
						stop(when = 0) {
							if (this.loop) {
								calls.loops--;
								calls.musicStopTime = when;
							}
							this.onended?.();
						}
					};
				}
			}
		});
	});
	const calls = () => page.evaluate(() => Reflect.get(window, 'audioTestCalls'));
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	const master = settings.getByRole('switch', { name: 'Play all audio', exact: true });
	const musicSwitch = settings.getByRole('switch', { name: 'Music', exact: true });
	const effectsSwitch = settings.getByRole('switch', { name: 'Sound effects', exact: true });
	const music = settings.getByRole('slider', { name: 'Music volume', exact: true });
	const effects = settings.getByRole('slider', { name: 'Sound effects volume', exact: true });
	const topBar = page.locator('.experience-header');
	const shortcut = topBar.locator('.header-audio');
	const expectAlignedAudioRows = async () => {
		const [masterBox, musicBox, effectsBox, musicToggle, effectsToggle] = await Promise.all(
			[master, music, effects, musicSwitch, effectsSwitch].map((control) => control.boundingBox())
		);
		for (const [slider, toggle] of [
			[musicBox!, musicToggle!],
			[effectsBox!, effectsToggle!]
		]) {
			expect(slider.y + slider.height / 2).toBeCloseTo(toggle.y + toggle.height / 2, 0);
			expect(toggle.x + toggle.width).toBeCloseTo(masterBox!.x + masterBox!.width, 0);
			expect(toggle.x).toBeGreaterThan(slider.x + slider.width);
			expect(slider.width).toBeGreaterThanOrEqual(44);
		}
	};
	await page.goto(baseURL!);
	const customize = page.locator('.customize-action');
	await expect(customize).toBeVisible();
	await customize.dispatchEvent('pointerdown', { pointerType: 'mouse' });
	await expect(shortcut).toBeVisible();
	const newCharacter = topBar.getByRole('button', { name: 'New character', exact: true });
	await expect(newCharacter).toBeVisible();
	expect((await shortcut.boundingBox())!.x).toBeLessThan((await newCharacter.boundingBox())!.x);
	expect(await calls()).toMatchObject({ opened: 0, loops: 0 });
	expect(audioRequests).toEqual([]);
	await enterStudio(page);
	await expect(shortcut).toBeVisible();
	await expect.poll(calls).toMatchObject({ opened: 1, loops: 1 });
	expect(audioRequests).toEqual([
		expect.stringMatching(/assets\/audioPlayback-.*\.js/),
		expect.stringMatching(/assets\/studio-ambient-[^/]+\.flac/)
	]);
	const loop = await page.evaluate(async (url) => {
		const rate = 48_000;
		const halfSecond = rate / 2;
		const offline = new OfflineAudioContext(1, rate, rate);
		const response = await fetch(url);
		const track = await offline.decodeAudioData(await response.arrayBuffer());
		const source = offline.createBufferSource();
		source.buffer = track;
		source.loop = true;
		source.connect(offline.destination);
		source.start(0, track.duration - 0.5);
		const rendered = (await offline.startRendering()).getChannelData(0);
		const original = track.getChannelData(0);
		let wrapError = 0;
		let nearbyStep = 0;
		let before = 0;
		let after = 0;
		for (let i = 0; i < halfSecond; i++) {
			const tail = rendered[i]!;
			const head = rendered[halfSecond + i]!;
			wrapError = Math.max(
				wrapError,
				Math.abs(tail - original[original.length - halfSecond + i]!),
				Math.abs(head - original[i]!)
			);
			before += tail * tail;
			after += head * head;
			if (i)
				nearbyStep = Math.max(
					nearbyStep,
					Math.abs(tail - rendered[i - 1]!),
					Math.abs(head - rendered[halfSecond + i - 1]!)
				);
		}
		return {
			frames: track.length,
			wrapError,
			levelDifference: Math.abs(10 * Math.log10(before / after)),
			seamStep: Math.abs(rendered[halfSecond]! - rendered[halfSecond - 1]!),
			nearbyStep
		};
	}, audioRequests[1]!);
	expect(loop.frames).toBe(160 * 48_000);
	expect(loop.wrapError).toBeLessThan(1e-5);
	expect(loop.levelDifference).toBeLessThan(0.2);
	expect(loop.seamStep).toBeLessThan(loop.nearbyStep);
	await expect(page.locator('.header-audio + .header-share')).toBeVisible();
	await shortcut.click();
	await expect(master).toBeChecked();
	await expect(musicSwitch).toBeChecked();
	await expect(effectsSwitch).toBeChecked();
	await expect(music).toHaveValue('50');
	await expect(effects).toHaveValue('50');
	const { gainTargets } = await calls();
	expect(gainTargets[0]).toBeCloseTo(0.05761, 5);
	expect(gainTargets[1]).toBeCloseTo(0.13796, 5);
	await music.press('End');
	await expect.poll(async () => (await calls()).gainTargets.at(-1)).toBeCloseTo(0.4, 5);
	await music.fill('50');
	await settings.getByRole('button', { name: 'Appearance', exact: true }).click();
	await settings.getByRole('radio', { name: 'Light', exact: true }).check();
	await settings.getByRole('button', { name: 'Audio', exact: true }).click();
	await expect(master).toBeChecked();
	expect(await calls()).toMatchObject({ loops: 1, musicStarts: 1 });
	await expectAlignedAudioRows();
	await effects.press('End');
	await expect(effects).toHaveValue('100');
	await expect(music).toHaveValue('50');
	expect((await calls()).gainTargets.at(-1)).toBeCloseTo(0.25, 5);
	await effects.press('ArrowLeft');
	await musicSwitch.uncheck();
	await expect(shortcut).toBeVisible();
	await expect.poll(calls).toMatchObject({ opened: 1, loops: 0, musicStopTime: 0.05 });
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await shortcut.click();
	await expect(musicSwitch).not.toBeChecked();
	await expect(effectsSwitch).toBeChecked();
	await effectsSwitch.uncheck();
	await expect(shortcut).toHaveCSS('display', 'none');
	await musicSwitch.check();
	await expect(shortcut).toBeVisible();
	await music.press('Home');
	await expect(shortcut).toHaveCSS('display', 'none');
	await music.fill('50');
	await expect(shortcut).toBeVisible();
	await master.uncheck();
	await expect(shortcut).toHaveCSS('display', 'none');
	await master.check();
	await expect(shortcut).toBeVisible();
	await expect(effectsSwitch).not.toBeChecked();
	await page.evaluate(() => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	expect(await calls()).toMatchObject({ opened: 1, loops: 0, musicStopTime: 0 });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.reload();
	await expect(page.locator('.customize-action, .experience-stage')).toBeVisible();
	expect(await calls()).toMatchObject({ opened: 0, loops: 0 });
	await enterStudio(page);
	await shortcut.click();
	await expect(master).toBeChecked();
	await expect(effectsSwitch).not.toBeChecked();
	await expect(effects).toHaveValue('99');
	await expect(music).toHaveValue('50');
	await page.setViewportSize({ width: 320, height: 568 });
	await expectAlignedAudioRows();
	await page.setViewportSize({ width: 390, height: 844 });
	await expect.poll(calls).toMatchObject({ opened: 1, loops: 1 });
	await effectsSwitch.check();
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(settings).toBeHidden();
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const tile = page.locator('[data-tile="hat_wizard"]');
	await tile.focus();
	await page.evaluate(() => document.body.setAttribute('data-fail-audio', ''));
	await tile.press('Enter');
	await expect(tile).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(calls).toMatchObject({ opened: 1, loops: 1, failed: true });
	expect(errors).toEqual([]);

	await shortcut.click();
	await master.uncheck();
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await page.setViewportSize({ width: 320, height: 568 });
	await expect(shortcut).toHaveCSS('display', 'none');
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await expect(shortcut).toHaveCSS('display', 'none');
	await topBar.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	await expect(master).not.toBeChecked();
	// Characters has no room for the shortcut at this width: it shows for one frame, then More holds it. New character
	// below has the room.
	await master.check();
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'New character', exact: true }).first().click();
	const creator = page.getByRole('region', { name: 'New character', exact: true });
	const draftName = creator.getByRole('textbox', {
		name: 'Character name (optional)',
		exact: true
	});
	await draftName.fill('Audio draft');
	// New character is a screen: its header is the top bar, with the same audio shortcut.
	await expect(shortcut).toHaveAccessibleName('Audio settings');
	await shortcut.click();
	await expect(settings).toBeVisible();
	await expect(creator).toBeVisible();
	await expect(settings.locator(':focus')).toHaveCount(1);
	await expect(draftName).toHaveValue('Audio draft');
	await master.uncheck();
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(draftName).toHaveValue('Audio draft');
	await expect(shortcut).toHaveCSS('display', 'none');
	await draftName.press('ControlOrMeta+,');
	await expect(settings).toBeVisible();
	await expect(creator).toBeVisible();
	await page.goBack();
	await expect(settings.getByRole('button', { name: 'Audio', exact: true })).toBeVisible();
	await page.goBack();
	await expect(settings).toBeHidden();
	await expect(draftName).toHaveValue('Audio draft');
});

async function reviewSelectedDraft(page: Page) {
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openGenerationReview(state.ui.selected.slice(4));
	});
}

async function standingItemCharacter(page: Page) {
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath);
		const projectPath = '/src/lib/store/project.ts',
			project = await import(projectPath);
		const dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		await s.copyDemo();
		const ctx = await project.loadProject(s.doc.id),
			m = ctx.rec.manifest;
		// A standing frame keeps the real pipeline small; the API duplicates it to meet the two-frame edit minimum.
		const walk = m.rig.animations.find((a: { id: string }) => a.id === 'walk');
		m.rig.animations = [
			{ ...walk, id: 'custom-standing', cells: 1, frames: walk.frames.slice(0, 1) }
		];
		m.rig.directions = m.rig.directions.filter((d: { id: string }) => d.id === 'south');
		delete m.rig.rest;
		m.items = m.items.filter((item: { id: string }) => item.id === m.rig.baseItem);
		const base = m.items[0].layers[0];
		base.cells = { 'custom-standing': { south: base.cells.walk.south.slice(0, 1) } };
		await db.put('projects', ctx.rec.id, ctx.rec);
		await s.openProject(ctx.rec.id);
	});
}

async function expectGenerationTileGeometry(tile: Locator, running = true) {
	const bounds = await tile.evaluate((element) => {
		const rect = element.getBoundingClientRect(),
			empty = element.closest('.slot-tiles')!.querySelector('.item-tile[data-variant="empty"]')!,
			emptyRect = empty.getBoundingClientRect(),
			emptyIcon = empty.querySelector('.bu-tile-art svg')!.getBoundingClientRect(),
			name = element.querySelector('.tile-name')!,
			time = element.querySelector('.generation-time')!,
			ring = element.querySelector('.generation-ring')?.getBoundingClientRect(),
			percent = element.querySelector('.generation-percent')?.getBoundingClientRect();
		const art = element.querySelector('.tile-art')!.getBoundingClientRect(),
			draftArt = element.querySelector('.generation-artwork')!.getBoundingClientRect();
		const line = (node: Element) => {
			const box = node.getBoundingClientRect(),
				style = getComputedStyle(node);
			return {
				height: box.height,
				lineHeight: parseFloat(style.lineHeight),
				top: box.top,
				bottom: box.bottom,
				left: box.left,
				right: box.right,
				whiteSpace: style.whiteSpace,
				overflow: style.overflow,
				ellipsis: style.textOverflow,
				color: style.color
			};
		};
		return {
			height: rect.height,
			width: rect.width,
			artSize: [art.width, art.height],
			draftArtSize: [draftArt.width, draftArt.height],
			emptyHeight: emptyRect.height,
			emptyWidth: emptyRect.width,
			left: rect.left,
			right: rect.right,
			bottom: rect.bottom,
			name: line(name),
			time: line(time),
			emptyNameBottom:
				empty.querySelector('.bu-tile-label')!.getBoundingClientRect().bottom - emptyRect.top,
			ring: ring && {
				stroke: getComputedStyle(element.querySelector('.generation-ring > .bu-ring-arc')!)
					.strokeWidth,
				width: ring.width,
				height: ring.height,
				top: ring.top,
				bottom: ring.bottom,
				centerX: ring.x + ring.width / 2 - rect.x,
				centerY: ring.y + ring.height / 2 - rect.y
			},
			iconCenterY: emptyIcon.y + emptyIcon.height / 2 - emptyRect.y,
			percent: percent && {
				top: percent.top,
				bottom: percent.bottom,
				height: percent.height,
				lineHeight: parseFloat(
					getComputedStyle(element.querySelector('.generation-percent')!).lineHeight
				)
			}
		};
	});
	expect(bounds.height).toBe(102);
	expect(bounds.height).toBe(bounds.emptyHeight);
	expect(bounds.width).toBeCloseTo(bounds.emptyWidth, 1);
	expect(bounds.draftArtSize).toEqual(running ? [12, 12] : bounds.artSize);
	for (const line of [bounds.name, bounds.time]) {
		expect(line.height).toBeCloseTo(line.lineHeight, 1);
		expect(line.whiteSpace).toBe('nowrap');
		expect(line.overflow).toBe('hidden');
		expect(line.ellipsis).toBe('ellipsis');
		expect(line.left).toBeGreaterThanOrEqual(bounds.left);
		expect(line.right).toBeLessThanOrEqual(bounds.right);
		expect(line.bottom).toBeLessThanOrEqual(bounds.bottom);
	}
	expect(bounds.time.color).not.toBe(bounds.name.color);
	expect(bounds.time.bottom).toBeCloseTo(bounds.name.top, 1);
	expect(bounds.name.bottom - (bounds.bottom - bounds.height)).toBeCloseTo(
		bounds.emptyNameBottom,
		1
	);
	if (running) {
		expect(bounds.ring!.stroke).toBe('2.25px');
		expect(bounds.ring!.width).toBe(24);
		expect(bounds.ring!.height).toBe(24);
		expect(bounds.ring!.centerX).toBeCloseTo(bounds.width / 2, 1);
		expect(bounds.ring!.centerY).toBeCloseTo(bounds.iconCenterY, 1);
		expect(bounds.percent!.height).toBeCloseTo(bounds.percent!.lineHeight, 1);
		expect(bounds.percent!.bottom).toBeLessThanOrEqual(bounds.ring!.top);
		expect(bounds.ring!.bottom).toBeLessThanOrEqual(bounds.time.top);
	}
}

async function showNotification(
	page: Page,
	message: string,
	options?: Parameters<typeof import('../../src/studio/state.svelte.ts').toast>[1]
) {
	await page.evaluate(
		async ({ message, options }) => {
			const path = '/src/studio/state.svelte.ts',
				state = await import(path);
			state.toast(message, options);
		},
		{ message, options }
	);
}

test('Settings About opens a page with build details and copies them', async ({ page }, info) => {
	const openSettings = async () => {
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Help…', exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	};
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	await page.goto('/');
	await openSettings();
	const about = settings.getByRole('button', { name: 'About', exact: true });
	const aboutIcon = about.locator('svg.lucide-info');
	const aboutLabel = about.getByText('About', { exact: true });
	const iconX = (await aboutIcon.boundingBox())?.x;
	const labelX = (await aboutLabel.boundingBox())?.x;
	await about.press('Enter');
	const heading = settings.getByRole('heading', { name: 'About', exact: true });
	await expect(heading).toBeFocused();
	expect((await aboutIcon.boundingBox())?.x).toBe(iconX);
	expect((await aboutLabel.boundingBox())?.x).toBe(labelX);
	await expect(settings.getByText('Pre-release', { exact: true })).toHaveCount(0);
	const version = await settings.getByText(/^Version \d+\.\d+\.\d+$/).innerText();
	const summary = settings.locator('.about-header');
	const editorVersion = `Pixiful ${pixifulVersion}`;
	await expect(summary.getByText(editorVersion, { exact: true })).toBeVisible();
	const repository = 'https://github.com/Shilo/PixelDoll';
	const source = settings.getByRole('button', { name: 'Open source Shilo/PixelDoll', exact: true });
	await expect(settings.getByText('Powered by PixelLab.', { exact: true })).toBeVisible();
	await expect(settings.getByText(/^Dress up your 2D game characters/)).toBeVisible();
	const commit = settings.getByRole('button', { name: /^View commit [a-f0-9]{7}$/i });
	const copy = summary.getByRole('button', { name: 'Copy details', exact: true });
	const panelWidth = await settings.locator('.settings-panel').evaluate((panel) => {
		const style = getComputedStyle(panel);
		return panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
	});
	for (const action of [source, commit]) {
		await expect(action).toHaveCSS('border-top-style', 'solid');
		expect((await action.boundingBox())?.width).toBeCloseTo(panelWidth, 0);
	}
	await expect(copy.locator('svg.lucide-copy')).toBeVisible();
	const copyBounds = (await copy.boundingBox())!;
	const summaryBounds = (await summary.boundingBox())!;
	expect(copyBounds.width).toBe(44);
	expect(copyBounds.height).toBe(44);
	expect(copyBounds.x + copyBounds.width).toBeCloseTo(summaryBounds.x + summaryBounds.width, 0);
	const opened = await page.evaluateHandle(() => {
		const calls: string[][] = [];
		window.open = (...args) => {
			calls.push(args.map(String));
			return null;
		};
		return calls;
	});
	await source.click();
	await commit.click();
	await settings.getByRole('button', { name: 'Privacy', exact: true }).click();
	await settings.getByRole('button', { name: 'Terms', exact: true }).click();
	const targets = await opened.jsonValue();
	const hash = targets[1]?.[0]?.split('/').at(-1);
	expect(hash).toMatch(/^[a-f0-9]{7,40}$/i);
	expect(targets).toEqual([
		[repository, '_blank', 'noopener,noreferrer'],
		[`${repository}/commit/${hash}`, '_blank', 'noopener,noreferrer'],
		[new URL('privacy.html', page.url()).href, '_blank', 'noopener,noreferrer'],
		['https://github.com/Shilo/Shilo/blob/main/TERMS.md', '_blank', 'noopener,noreferrer']
	]);
	await expect(source.locator('svg.lucide-external-link')).toBeVisible();
	await expect(commit.locator('svg.lucide-external-link')).toBeVisible();
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	await copy.click();
	await expect
		.poll(() =>
			page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'))
		)
		.toBe(
			[
				`PixelDoll ${version.replace(/^Version /, '')} (${repository}/commit/${hash})`,
				pixifulVersionDetails
			].join('\n')
		);
	await page.setViewportSize({ width: 320, height: 568 });
	await expect(copy).toBeInViewport();
	await expect(source).toBeInViewport();
	await settings.getByRole('button', { name: 'Back to Settings', exact: true }).click();
	await expect(about).toBeVisible();
	await about.press('Enter');
	await expect(heading).toBeFocused();
	await expect(heading).toHaveCSS('clip-path', 'none');
	const compactHeader = settings.locator('.sheet-head');
	const headerBounds = await compactHeader.boundingBox();
	const titleBounds = await compactHeader.getByText('About', { exact: true }).boundingBox();
	expect(headerBounds).not.toBeNull();
	expect(titleBounds).not.toBeNull();
	expect(
		Math.abs(titleBounds!.x + titleBounds!.width / 2 - (headerBounds!.x + headerBounds!.width / 2))
	).toBeLessThanOrEqual(1);
	const dev = info.config.projects.find((project) => project.name === 'browser-selftests')!.use
		.baseURL!;
	await page.goto(dev);
	await page.setViewportSize({ width: 844, height: 390 });
	const devTitle = await page.locator('.identity').getAttribute('title');
	expect(devTitle).toMatch(/^v\d+\.\d+\.\d+-dev/);
	expect(devTitle).toContain('\n');
	expect(devTitle).toContain('About');
	await openSettings();
	await expect(settings.getByRole('button', { name: 'Back to Settings', exact: true })).toHaveCount(
		0
	);
	await about.click();
	await expect(settings.getByText(/^Version \d+\.\d+\.\d+-dev$/)).toBeVisible();
	await expect(settings.getByText('Development', { exact: true })).toBeVisible();
	await expect(settings.getByRole('button', { name: 'Check for updates' })).toHaveCount(0);
	await settings
		.getByRole('searchbox', { name: 'Search settings', exact: true })
		.fill('check for updates');
	await expect(settings.getByRole('status')).toHaveText('No settings match your search.');
});

test.describe('Settings on a touchscreen', () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

	test('keeps search unfocused until tapped', async ({ page }) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'More options', exact: true }).tap();
		await page.getByRole('button', { name: 'Settings…', exact: true }).tap();
		const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
		const search = settings.getByRole('searchbox', { name: 'Search settings', exact: true });
		await expect(search).toBeVisible();
		await expect(search).not.toBeFocused();
		await settings.getByRole('button', { name: 'About', exact: true }).tap();
		await settings.getByRole('button', { name: 'Back to Settings', exact: true }).tap();
		await expect(search).toBeVisible();
		await expect(search).not.toBeFocused();
		await search.tap();
		await expect(search).toBeFocused();
	});
});

test('notifications support optional titles, keyboard dismissal and visible errors inside dialogs', async ({
	page
}, info) => {
	const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	await page.addInitScript(() => {
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.goto(dev);
	const notice = page.locator('.toast');
	await showNotification(page, 'Check your connection.', {
		title: 'Connection warning',
		tone: 'warning'
	});
	await expect(notice.locator('.bu-notice-content > strong')).toHaveText('Connection warning');
	await expect(notice).toContainText('Check your connection.');
	await expect(notice.locator('[data-tone]')).toHaveAttribute('data-tone', 'warning');
	const world = page.locator('.selection-world');
	await world.focus();
	const dismiss = () => notice.getByRole('button', { name: 'Dismiss notification' });
	await dismiss().focus();
	await page.keyboard.press('Enter');
	await expect(notice).toHaveCount(0);
	await expect(world).toBeFocused();
	// So does a notice that gives way to another.
	await showNotification(page, 'Saved changes');
	await dismiss().focus();
	await showNotification(page, 'Item removed', { duration: 0 });
	await expect(world).toBeFocused();
	await dismiss().click();
	await showNotification(page, 'Preparing download…', { pending: true });
	await expect(notice).toContainText('Preparing download…');
	await expect(notice.locator('.bu-notice-indicator .bu-ring[data-spin]')).toBeVisible();
	await expect(notice.locator('.bu-notice > svg')).toHaveCount(0);
	await showNotification(page, 'Saved changes');
	await expect(notice.locator('.bu-notice-indicator')).toHaveCount(0);
	await expect(notice).toContainText('Saved changes');
	await expect(notice.locator('strong')).toHaveCount(0);
	await dismiss().click();
	await enterStudio(page);
	await showNotification(page, 'Preview details', {
		title: 'Preview',
		tone: 'warning',
		duration: 0
	});
	await expect(notice).toContainText('Preview details');
	await expect(
		notice.getByRole('button', { name: 'Report this problem', exact: true })
	).toHaveCount(0);
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toBeVisible();
	await expect(notice).toHaveCount(0);
	await showNotification(page, 'Could not save your character.', { tone: 'danger' });
	await expect(dialog.getByRole('alert')).toContainText('Could not save your character.');
	await showNotification(page, 'Downloaded example.zip');
	// What worked shows beside the error, which stays until it is dismissed.
	await expect(
		dialog.getByRole('status').filter({ hasText: 'Downloaded example.zip' })
	).toBeVisible();
	const failure = dialog.getByRole('alert');
	await expect(failure).toContainText('Could not save your character.');
	await failure.getByRole('button', { name: 'Dismiss notification' }).click();
	await expect(failure).toHaveCount(0);
	await expect(dialog).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await showNotification(page, 'Could not save before opening Export.', { tone: 'danger' });
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await expect(dialog.getByRole('alert')).toContainText('Could not save before opening Export.');
	await page.setViewportSize({ width: 320, height: 568 });
	await showNotification(
		page,
		'Could not save. ' + 'Detailed-recovery-information-without-spaces'.repeat(35),
		{ tone: 'danger' }
	);
	await expect.poll(() => notice.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
	// Inside a sheet the long message stays under its title and close button and above its bottom edge.
	await expect
		.poll(() =>
			notice.evaluate((el) => {
				const r = el.getBoundingClientRect(),
					dialog = el.closest('dialog')!.getBoundingClientRect(),
					head = el.closest('dialog')!.querySelector('.sheet-head')!.getBoundingClientRect();
				return r.top >= head.bottom && r.bottom <= dialog.bottom;
			})
		)
		.toBe(true);
	await notice.evaluate((el) => (el.scrollTop = el.scrollHeight));
	const close = await dismiss().boundingBox();
	expect(close).not.toBeNull();
	expect(close!.x).toBeGreaterThanOrEqual(0);
	expect(close!.y).toBeGreaterThanOrEqual(0);
	expect(close!.x + close!.width).toBeLessThanOrEqual(320);
	expect(close!.y + close!.height).toBeLessThanOrEqual(568);
	await dismiss().click();
	await expect(notice).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	// On a phone's Customize screen a long message scrolls inside its region, never down over the equipment sheet.
	await page.setViewportSize({ width: 390, height: 844 });
	await showNotification(page, 'Saved. ' + 'A long status message that keeps going. '.repeat(60), {
		duration: 0
	});
	await expect(notice).toBeVisible();
	await expect
		.poll(async () => {
			const toast = (await notice.boundingBox())!,
				sheet = (await page.locator('.equipment-rail').boundingBox())!;
			return toast.y + toast.height <= sheet.y - 11;
		})
		.toBe(true);
	expect(await notice.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
	await dismiss().click();
	// An uncaught error gets a notice whose Report previews the public issue; nothing from the error text leaks into it.
	await page.evaluate(() =>
		setTimeout(() => {
			throw new TypeError(
				'Bad token=sk-ant-api03-AbCdEf123456GhIjKl789012 at C:\\Users\\me\\a.png'
			);
		})
	);
	await expect(notice).toContainText('Something went wrong.');
	// The body stays a button, named by the message alone; Report is its own target and does not dismiss the notice.
	const unexpected = 'Something went wrong. If it keeps happening, please report it.';
	await expect(notice.locator('.bu-notice-activate')).toHaveAccessibleName(unexpected);
	const reportButton = notice.getByRole('button', { name: 'Report this problem', exact: true });
	await expect(reportButton).toHaveAttribute('data-variant', 'outline');
	const description = notice.getByText(unexpected, { exact: true });
	const descriptionBox = (await description.boundingBox())!;
	const reportBox = (await reportButton.boundingBox())!;
	expect(reportBox.x).toBeCloseTo(descriptionBox.x, 0);
	expect(reportBox.y).toBeGreaterThanOrEqual(descriptionBox.y + descriptionBox.height);
	await reportButton.click();
	const report = page.getByRole('dialog', { name: 'Report this problem', exact: true });
	await expect(report).toBeVisible();
	await expect(notice).toContainText('Something went wrong.');
	await expect(report).toContainText('Error type: TypeError');
	await expect(report).not.toContainText('sk-ant');
	const href = await report.getByRole('link', { name: 'Open on GitHub' }).getAttribute('href');
	expect(href).toMatch(
		/^https:\/\/github\.com\/Shilo\/PixelDoll\/issues\/new\?template=problem-report\.yml&title=/
	);
	expect(href).not.toContain('sk-ant');
	expect(new URL(href!).searchParams.get('details')).toBe(
		(await report.locator('pre').textContent())!.split('Technical details\n')[1]
	);
	// Where the browser refuses the clipboard, the way to copy by hand is in view and the buttons stay under the pointer.
	await page.evaluate(() => {
		navigator.clipboard.writeText = () =>
			Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'));
	});
	const copyReport = report.getByRole('button', { name: 'Copy report', exact: true });
	const [atCopy, atOpen] = [
		await pointOf(copyReport),
		await pointOf(report.getByRole('link', { name: 'Open on GitHub' }))
	];
	await page.mouse.click(atCopy.x, atCopy.y);
	await expect(report.getByRole('alert')).toBeInViewport({ ratio: 1 });
	expect(await controlAt(page, atCopy)).toBe('Copy report');
	expect(await controlAt(page, atOpen)).toContain('Open on GitHub');
	await report.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(report).toHaveCount(0);
	// Pressing the message itself still dismisses the notice.
	const text = (await notice.getByText(unexpected, { exact: true }).boundingBox())!;
	await page.mouse.click(text.x + 4, text.y + text.height / 2);
	await expect(notice).toHaveCount(0);
});

test('tips point at each control in order, end on their action, and come back in place', async ({
	page,
	baseURL
}) => {
	await page.goto(baseURL!);
	const customize = page.locator('.customize-action');
	await expect(customize).toBeVisible({ timeout: 20_000 });
	const tip = page.locator('[data-tip]');
	const heading = (name: string) => tip.getByRole('heading', { name, exact: true });
	// The arrow lands on the control the tip is about.
	const pointsAt = async (target: Locator) => {
		const arrow = (await tip.locator('.bu-popover-arrow').boundingBox())!;
		const box = (await target.boundingBox())!;
		const side = await tip.getAttribute('data-side');
		// Above or below, the arrow lines up across the control; beside it, along it.
		const [at, start, size] =
			side === 'left' || side === 'right'
				? [arrow.y + arrow.height / 2, box.y, box.height]
				: [arrow.x + arrow.width / 2, box.x, box.width];
		expect(at).toBeGreaterThan(start);
		expect(at).toBeLessThan(start + size);
	};
	await expect(heading('Dress up the demo')).toBeVisible();
	await pointsAt(customize);
	// By keyboard, Tab from the control reaches the tip's close button. Closing returns focus to the control and never
	// brings up the next tip in its place.
	await customize.focus();
	await page.keyboard.press('Tab');
	await expect(tip.getByRole('button', { name: 'Close tip' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(tip).toHaveCount(0);
	await expect(customize).toBeFocused();
	await customize.click();
	// Gear not worn yet comes first.
	const hat = page.locator('#customization-panel [data-tile="hat_wizard"]');
	await expect(heading('Try on gear')).toBeVisible();
	await pointsAt(hat);
	await hat.click();
	await expect(heading('Take it into your game')).toBeVisible();
	// Tips never take focus from the work.
	await expect(hat).toBeFocused();
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await expect(tip).toHaveCount(0);
	await page.keyboard.press('Escape');
	// Back on Characters, the other path.
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await expect(heading('Make your own')).toBeVisible();
	const newCharacter = page.getByRole('button', { name: 'New character', exact: true });
	await pointsAt(newCharacter);
	// Opening the creation screen ends the tip.
	await newCharacter.click();
	await expect(tip).toHaveCount(0);
	await expect(creationPanel(page, 'New character')).toBeVisible();
	await page.getByRole('button', { name: 'Back to Characters', exact: true }).click();
	// Connect explains PixelLab on its sign-up button the first time, inside the dialog; typing a key means they have met it.
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Connect PixelLab…', exact: true }).click();
	await expect(heading('What is PixelLab?')).toBeVisible();
	await expect(page.locator('dialog[open] [data-tip]')).toHaveCount(1);
	await pointsAt(page.getByRole('link', { name: 'Start free trial' }));
	const key = page.getByLabel('Paste your Secret API key');
	await key.fill('x');
	await expect(tip).toHaveCount(0);
	await key.fill('');
	await page.keyboard.press('Escape');
	expect(await page.evaluate(() => localStorage.getItem('pixeldoll.tips'))).toBe(
		'["customize","export","gear","new-character","pixellab"]'
	);
	await page.reload();
	await enterStudio(page);
	// A refresh that reopens Customize has not opened it: the demo tip, not done yet, still waits on Characters.
	const notCustomized = '["export","gear","new-character","pixellab"]';
	await page.evaluate((done) => localStorage.setItem('pixeldoll.tips', done), notCustomized);
	await page.reload();
	await expect(page.locator('.experience-stage')).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('h1')).toHaveText('Adventurer');
	expect(await page.evaluate(() => localStorage.getItem('pixeldoll.tips'))).toBe(notCustomized);
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await expect(heading('Dress up the demo')).toBeVisible();
	await customize.click();
	await expect(page.locator('.experience-stage')).toBeVisible();
	// An own character: Make your own ends by itself, and its own tips appear where they apply.
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Make editable copy', exact: true }).click();
	await expect(page.locator('h1')).toHaveText('Adventurer copy');
	await expect(heading('Add gear')).toBeVisible();
	// The tip points at a slot's +, which shows only on hover with a mouse: the tip keeps it shown meanwhile.
	await page.mouse.move(0, 0);
	const newHeadItem = page.getByRole('button', { name: 'New head item', exact: true });
	await expect(newHeadItem).toHaveAttribute('data-tip-revealed', '');
	await expect(newHeadItem).toHaveCSS('pointer-events', 'auto');
	await pointsAt(newHeadItem);
	await tip.getByRole('button', { name: 'Close tip' }).click();
	await page.getByRole('tab', { name: 'Moves', exact: true }).click();
	// The editable demo has missing artwork, but none of it can be generated yet.
	await expect(heading('Add a move')).toBeVisible();
	await expect(heading('Fit gear to this move')).toHaveCount(0);
	await tip.locator('.tip-copy p').click();
	await expect(tip).toHaveCount(0);
	expect(await page.evaluate(() => localStorage.getItem('pixeldoll.tips'))).toContain('"add-move"');
	await page.getByRole('tab', { name: 'States', exact: true }).click();
	await expect(heading('Add a state')).toBeVisible();
	await pointsAt(page.locator('[data-tip-anchor="add-state"]'));
	await page.getByRole('tab', { name: 'Moves', exact: true }).click();
	await expect(tip).toHaveCount(0);
	// Asked for again, tips start over where the person is.
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: /^Help/ }).click();
	await page.getByRole('button', { name: 'Show tips again', exact: true }).click();
	await expect(heading('Add a move')).toBeVisible();
	await expect(page.locator('h1')).toHaveText('Adventurer copy');
	expect(await page.evaluate(() => localStorage.getItem('pixeldoll.tips'))).toBe('[]');
	await tip.locator('.bu-popover-arrow').click();
	await expect(tip).toHaveCount(0);
	expect(await page.evaluate(() => localStorage.getItem('pixeldoll.tips'))).toBe('["add-move"]');
});

test('returning visits keep library backup in More options and preserve archives', async ({
	page
}, info) => {
	const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	await page.addInitScript(() => localStorage.setItem('pixeldoll.visited', '1'));
	await page.goto(dev);
	await expect(page.locator('.customize-action')).toBeVisible();
	await expect(page.locator('.toast').filter({ hasText: /Pre-release · v/ })).toHaveCount(0);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	const menu = page.locator('#experience-options');
	const menuBackup = menu.getByRole('button', { name: 'Back up library', exact: true });
	await expect(menuBackup.locator('+ button')).toHaveAccessibleName('Activity…');
	await page.evaluate(async () => {
		const dbPath = '/src/lib/store/db.ts';
		const db = await import(dbPath);
		await db.put('projects', 'rig-older', { id: 'rig-older', manifest: { format: 0 } });
	});
	await menuBackup.evaluate((button) => {
		new MutationObserver(() => {
			if (button.getAttribute('aria-busy') === 'true' && button.matches(':disabled'))
				document.body.dataset.observedBackupBusy = 'true';
		}).observe(button, { attributes: true });
	});
	const downloading = page.waitForEvent('download');
	await menuBackup.click();
	const download = await downloading;
	await expect(page.locator('body')).toHaveAttribute('data-observed-backup-busy', 'true');
	expect(download.suggestedFilename()).toMatch(/\.backup\.zip$/);
	const files = await unzip(new Uint8Array(readFileSync((await download.path())!)));
	expect(JSON.parse(new TextDecoder().decode(files.get('backup.json'))).format).toBe(
		'pixeldoll-backup/1'
	);
	const archive = [...files.keys()].find((name) => name.startsWith('archives/'));
	expect(archive).toMatch(/^archives\/[a-f0-9]{64}\.zip$/);
	await expect(page.getByText('Backup is ready to download.', { exact: true })).toHaveCount(0);
});

test('an AI app’s spending approval keeps Cancel and its checkbox under the pointer when the balance arrives late', async ({
	page,
	context
}, info) => {
	const dev = info.config.projects.find((project) => project.name === 'browser-selftests')!.use
		.baseURL!;
	let sendBalance!: () => void;
	let balance = Promise.resolve();
	await context.route('https://api.pixellab.ai/v2/balance', async (route) => {
		await balance;
		await route.fulfill({
			json: {
				credits: { type: 'usd', usd: 4.2 },
				subscription: {
					status: 'active',
					plan: 'Tier 3: Pixel Architect',
					generations: 900,
					total: 1000
				}
			}
		});
	});
	await openStudio(page, dev);
	const approval = page.getByRole('alertdialog');
	const purpose = 'A winter coat and matching boots in all four directions';
	for (const viewport of [
		{ width: 1280, height: 800 },
		{ width: 320, height: 568 }
	]) {
		await page.setViewportSize(viewport);
		balance = new Promise((resolve) => (sendBalance = resolve));
		// The request an AI app makes, answered in this window; the Desktop app offers automatic approval with it.
		const answer = page.evaluateHandle(async (purpose) => {
			const paths = [
				'/src/studio/automation/paid/approval.ts',
				'/src/desktop/approvals.ts',
				'/src/lib/app.svelte.ts'
			];
			const [{ askApproval }, { installApprovals }, { app }] = (await Promise.all(
				paths.map((path) => import(path))
			)) as [
				typeof import('../../src/studio/automation/paid/approval.ts'),
				typeof import('../../src/desktop/approvals.ts'),
				typeof import('../../src/lib/app.svelte.ts')
			];
			installApprovals();
			app.key = 'test-only-approval-key';
			app.balance = null;
			return {
				answered: askApproval(
					{
						id: crypto.randomUUID(),
						purpose,
						generations: 40,
						clientLabel: 'Claude Desktop',
						autoApproval: { limit: 100, enabled: false, blocked: false, approvedToday: 0 }
					},
					new AbortController().signal
				)
			};
		}, purpose);
		const cancel = approval.getByRole('button', { name: 'Cancel', exact: true });
		const optIn = approval.getByRole('checkbox');
		await expect(approval.getByText('Checking', { exact: false })).toHaveCount(1);
		// What will be paid for can be read before anything is approved.
		await expect(approval.getByText(purpose)).toBeInViewport({ ratio: 1 });
		const atCancel = await pointOf(cancel);
		await optIn.scrollIntoViewIfNeeded();
		const atOptIn = await pointOf(optIn);
		sendBalance();
		await expect(approval.getByText('100 / 1,000')).toHaveCount(1);
		await page.mouse.click(atOptIn.x, atOptIn.y);
		// Turning it on moves neither the checkbox nor Cancel, so a second press takes it back.
		await expect(optIn).toBeChecked();
		await page.mouse.click(atOptIn.x, atOptIn.y);
		await expect(optIn).not.toBeChecked();
		expect(await controlAt(page, atCancel)).toBe('Cancel');
		await page.mouse.click(atCancel.x, atCancel.y);
		expect(await (await answer).evaluate(({ answered }) => answered)).toBe('denied');
		await expect(approval).toHaveCount(0);
	}
});

test('Library deletes local work only after confirmation and offers a backup first', async ({
	page,
	context
}, info) => {
	const dev = info.config.projects.find((project) => project.name === 'browser-selftests')!.use
		.baseURL!;
	await context.route('https://api.pixellab.ai/v2/balance', (route) =>
		route.fulfill({
			json: {
				credits: { type: 'usd', usd: 0 },
				subscription: { type: 'generations', status: 'active', generations: 0, total: 100 }
			}
		})
	);
	await openStudio(page, dev);
	const character = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		const exportPath = '/src/lib/store/export-settings.ts';
		const dbPath = '/src/lib/store/db.ts';
		const state = await import(statePath);
		await state.copyDemo();
		await (await import(exportPath)).saveExportSetting({ engine: 'unity' });
		await (
			await import(dbPath)
		).put('projects', 'rig-older', {
			id: 'rig-older',
			manifest: { format: 0 }
		});
		localStorage.setItem('pixellabApiKey', 'synthetic-deletion-key');
		return state.doc.id as string;
	});
	const saved = () =>
		page.evaluate(async (id) => {
			const exportPath = '/src/lib/store/export-settings.ts';
			const dbPath = '/src/lib/store/db.ts';
			const db = await import(dbPath);
			return {
				character: Boolean(await db.get('projects', id)),
				archive: Boolean(await db.get('projects', 'rig-older')),
				engine: (await (await import(exportPath)).readExportSettings()).engine,
				keyKept: localStorage.getItem('pixellabApiKey') === 'synthetic-deletion-key'
			};
		}, character);
	const original = { character: true, archive: true, engine: 'unity', keyKept: true };
	expect(await saved()).toEqual(original);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	await settings.getByRole('button', { name: 'Library', exact: true }).click();
	const danger = settings.locator('section[data-setting="delete-work"]');
	await expect(
		settings.locator('hr.bu-separator + section[data-setting="delete-work"]')
	).toBeVisible();
	const remove = danger.getByRole('button', { name: 'Delete local work…', exact: true });
	await expect(remove).toBeVisible();
	await remove.click();
	const confirmation = page.getByRole('alertdialog', { name: 'Delete all local work?' });
	const cancel = confirmation.getByRole('button', { name: 'Cancel', exact: true });
	await expect(cancel).toBeFocused();
	const deleteButton = confirmation.getByRole('button', { name: 'Delete all', exact: true });
	const confirmDelete = confirmation.getByRole('button', { name: 'Confirm', exact: true });
	await deleteButton.dblclick();
	await expect(confirmDelete).toBeVisible();
	expect(await saved()).toEqual(original);
	await cancel.focus();
	await expect(deleteButton).toBeVisible();
	const box = (await confirmation.boundingBox())!;
	await page.mouse.move(box.x + 12, box.y + 12);
	await page.mouse.down();
	await page.mouse.move(4, 4);
	await page.mouse.up();
	await expect(confirmation).toBeVisible();
	await page.mouse.click(4, 4);
	await expect(confirmation).toHaveCount(0);
	await expect(settings).toBeVisible();
	await remove.click();
	await cancel.click();
	expect(await saved()).toEqual(original);

	// The paid call is finished and the preview belongs to a character other than the one on screen.
	await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts';
		const statePath = '/src/studio/state.svelte.ts';
		const appearancePath = '/src/studio/appearanceEdit.ts';
		const queuePath = '/src/lib/pixellab/queue.ts';
		const pngPath = '/src/lib/image/pngraw.ts';
		const db = await import(dbPath);
		const state = await import(statePath);
		const { encodePngBytes } = await import(pngPath);
		const target = { projectId };
		const { source, rec } = await (await import(appearancePath)).loadAppearance(target);
		const { direction, image } = source.views[0];
		const sha = await db.putBlob(await encodePngBytes(image));
		const id = 'offline-appearance';
		const endpoint = '/edit-images-v2';
		rec.appearanceEdits = {
			'': {
				id,
				target: { ...target, clip: source.clip },
				sourceVersion: source.version,
				description: 'Change the shirt',
				choice: 'underwear',
				model: 'pro',
				plan: {
					kind: 'ready',
					endpoint,
					method: 'text',
					cellSize: source.size,
					batches: [{ transport: 'cells', facingIds: [direction] }],
					warnings: [],
					cost: { kind: 'estimate', minGenerations: 10, maxGenerations: 10 }
				}
			}
		};
		await db.put('projects', projectId, rec);
		await db.put('jobs', id, {
			id,
			state: 'done',
			label: 'Edited copy',
			endpoint,
			method: 'POST',
			tag: 'studio-appearance',
			activityScope: `appearance:${id}:0`,
			createdAt: Date.now(),
			finishedAt: Date.now(),
			jobs: [{ done: true, results: [{ label: '0', sha }] }]
		});
		await (await import(queuePath)).queue.load();
		await state.openProject('fixture:s2');
	}, character);
	await remove.click();
	await deleteButton.click();
	await confirmDelete.click();
	await expect(confirmation).toContainText('Save or discard your previews in Activity');
	expect(await saved()).toEqual(original);
	await confirmation.getByRole('button', { name: 'Activity', exact: true }).click();
	const activity = page.getByRole('dialog', { name: 'Activity', exact: true });
	const pending = activity.getByRole('region', { name: 'Pending work' });
	await expect(pending).toContainText('Ready to review');
	await pending.getByRole('button', { name: 'Open Edited copy · Adventurer copy' }).click();
	const appearance = page.getByRole('dialog', { name: /Edited copy/ });
	await appearance.getByRole('button', { name: 'Discard', exact: true }).click();
	await appearance.getByRole('button', { name: 'Confirm discard', exact: true }).click();
	await expect(
		appearance.getByRole('button', { name: 'Confirm discard', exact: true })
	).toHaveCount(0);
	await appearance.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	await remove.click();
	const downloading = page.waitForEvent('download');
	await confirmation.getByRole('button', { name: 'Back up library', exact: true }).click();
	const download = await downloading;
	const files = await unzip(new Uint8Array(readFileSync((await download.path())!)));
	const index = new TextDecoder().decode(files.get('backup.json'));
	expect(index).toContain(character);
	expect(index).not.toContain('synthetic-deletion-key');
	expect([...files.keys()].some((name) => name.startsWith('archives/'))).toBe(true);
	await deleteButton.press('Enter');
	await expect(confirmDelete).toBeFocused();
	expect(await saved()).toEqual(original);
	const other = await context.newPage();
	await openStudio(other, dev);
	await expect(other).toHaveTitle('PixelDoll (2)');
	const third = await context.newPage();
	await openStudio(third, dev);
	await expect(third).toHaveTitle('PixelDoll (3)');
	await confirmDelete.press('Enter');
	await expect(confirmation).toContainText('Close other PixelDoll tabs and windows');
	await expect(confirmation).toContainText(
		'Open PixelDoll tabs or windows include PixelDoll (2) and PixelDoll (3).'
	);
	await expect(confirmation.getByRole('button', { name: 'Continue in this tab' })).toHaveCount(0);
	expect(await saved()).toEqual(original);
	await other.close();
	await third.close();
	// Chromium can finish closing a page before releasing its shared storage lock.
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const { held } = await navigator.locks.query();
				return held?.filter(({ name }) => name === 'pixeldoll-storage').length;
			})
		)
		.toBe(1);
	await deleteButton.press('Enter');
	await expect(confirmDelete).toBeFocused();
	const reloaded = page.waitForEvent('load');
	await confirmDelete.press('Enter');
	await reloaded;
	await expect(settings).toHaveCount(0);
	expect(await saved()).toEqual({ ...original, character: false });
});

test('Library downloads the raw PixelLab results a saved character still has', async ({
	page
}, info) => {
	const dev = info.config.projects.find((project) => project.name === 'browser-selftests')!.use
		.baseURL!;
	await openStudio(page, dev);
	await page.evaluate(async () => {
		const dbPath = '/src/lib/store/db.ts';
		const pngPath = '/src/lib/image/pngraw.ts';
		const db = await import(dbPath);
		const { encodePngBytes } = await import(pngPath);
		const sha = await db.putBlob(
			await encodePngBytes({ w: 2, h: 2, data: new Uint8ClampedArray(16) })
		);
		const requestHash = 'abc123';
		await db.put('projects', 'rig-originals', {
			id: 'rig-originals',
			savedAt: new Date().toISOString(),
			manifest: {
				format: 'pixeldoll/3',
				name: 'Originals Test',
				items: [
					{ provenance: [{ requestHash: `sha256:${requestHash}`, jobId: 'remote-originals' }] }
				]
			}
		});
		await db.put('jobs', 'job-originals', {
			id: 'job-originals',
			label: 'Raw result',
			method: 'POST',
			endpoint: '/characters/animations',
			params: {},
			inputs: [],
			requestHash,
			state: 'done',
			attempts: 1,
			nextAt: 0,
			createdAt: 0,
			gens: 1,
			usd: 0,
			jobs: [
				{
					id: 'remote-originals',
					status: 'completed',
					done: true,
					results: [{ label: 'frame', sha }]
				}
			]
		});
	});
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	await settings.getByRole('button', { name: 'Library', exact: true }).click();
	const downloading = page.waitForEvent('download');
	await settings
		.getByRole('button', { name: 'Download original generations', exact: true })
		.click();
	const download = await downloading;
	expect(download.suggestedFilename()).toMatch(/-originals\.zip$/);
	const files = await unzip(new Uint8Array(readFileSync((await download.path())!)));
	expect(files.has('01-originals-test/01-characters-animations/frame.png')).toBe(true);
	const requests = new TextDecoder().decode(files.get('01-originals-test/requests.json'));
	expect(requests).toContain('job-originals');
});

test('Settings saves creation choices across reload and resets them by scope', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	// Not about onboarding: the first-visit tips are already done.
	await page.addInitScript(() => {
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	const sheet = (tab: Page) => tab.getByRole('dialog', { name: 'Settings', exact: true });
	const openSettings = async (tab = page) => {
		await tab.getByRole('button', { name: 'More options', exact: true }).click();
		await tab.getByRole('button', { name: 'Settings…', exact: true }).click();
	};
	const choices = [
		['Character', 'character-model', 'pro', 'v3', 'picker'],
		['Character', 'body-size', '68', '64', 'input'],
		['Character', 'frame-size', 'custom', 'auto', 'select'],
		['Character', 'custom-frame', '112', null, 'input'],
		['Character', 'direction-presets', 'four', 'eight', 'select'],
		['Character', 'base-clothing', 'none', 'underwear', 'select'],
		['Move', 'move-model', 'v3', 'skeleton-v3', 'picker'],
		['Move', 'move-frames', '6', 'auto', 'select'],
		['Move', 'item-drawing', 'sheet', 'skeleton', 'picker'],
		['State', 'state-model', 'pixen', 'pro', 'picker'],
		['Item', 'item-model', 'pro-flash', 'automatic', 'picker']
	] as const;
	const controlAt = async (section: string, field: string, tab = page) => {
		const settings = sheet(tab);
		const sectionButton = settings
			.getByRole('navigation', { name: 'Settings', exact: true })
			.getByRole('button', { name: section, exact: true });
		if ((await sectionButton.getAttribute('aria-current')) !== 'page') await sectionButton.click();
		return settings.locator(`[data-setting="${field}"] :is(select, input, .model-trigger)`);
	};
	const assertChoices = async (saved: boolean, tab = page) => {
		for (const [section, field, value, initial, tag] of choices) {
			const control = await controlAt(section, field, tab);
			const expected = saved ? value : initial;
			if (expected === null) await expect(control).toHaveCount(0);
			// An AI model picker holds its chosen ID as the trigger's value.
			else if (tag === 'picker') await expect(control).toHaveAttribute('value', expected);
			else await expect(control).toHaveValue(expected);
		}
	};
	const settings = sheet(page);
	await openStudio(page, '/#/');
	await openSettings();
	await controlAt('Character', 'character-model');
	await expect(settings.locator('[data-setting] > label')).toHaveText([
		'AI model',
		'Body size',
		'Frame size',
		'Direction',
		'Base clothing'
	]);
	await controlAt('Move', 'move-model');
	await expect(
		settings.getByRole('combobox', { name: 'Frames', exact: true }).locator('option:checked')
	).toHaveText('Automatic');
	await expect(
		settings.getByText(/Walking and custom moves usually start at 8 frames/)
	).toBeVisible();
	const itemMethod = await controlAt('Item', 'item-method');
	await expect(itemMethod).toHaveCount(0);
	await assertChoices(false);
	for (const [section, field, value, , tag] of choices) {
		const control = await controlAt(section, field);
		if (tag === 'input') {
			await control.fill(value);
			await control.press('Tab');
		} else if (tag === 'picker') {
			await control.click();
			await page.locator(`.model-menu:popover-open [role=menuitemradio][value="${value}"]`).click();
		} else await control.selectOption(value);
	}
	// A saved default is preselected, but Recommended stays on the app's own pick, listed first.
	await (await controlAt('Move', 'item-drawing')).click();
	const drawingRows = page.locator('.model-menu:popover-open [role=menuitemradio]');
	await expect(drawingRows.first()).toHaveAttribute('value', 'skeleton');
	await expect(drawingRows.first()).toHaveAccessibleName(/, Recommended$/);
	await expect(drawingRows.filter({ hasText: 'Recommended' })).toHaveCount(1);
	await expect(drawingRows.and(page.locator('[aria-checked="true"]'))).toHaveAttribute(
		'value',
		'sheet'
	);
	await page.keyboard.press('Escape');
	const suggestions = (tab = page) =>
		sheet(tab).getByRole('region', { name: 'Prompt suggestions', exact: true });
	const titles = (tab = page) => suggestions(tab).getByRole('textbox', { name: /^Title: \d+$/ });
	const prompts = (tab = page) =>
		suggestions(tab).getByRole('textbox', { name: /^Prompt \(English\): \d+$/ });
	await controlAt('Item', 'suggestion-profile');
	const picker = settings.getByRole('combobox', { name: 'Slot', exact: true });
	await picker.selectOption('item.hair');
	await titles().first().fill('Short curls');
	await titles().first().press('Tab');
	await picker.selectOption('item.head');
	const rows = suggestions().locator('li');
	const add = suggestions().getByRole('button', { name: 'Add suggestion', exact: true });
	await add.click();
	await expect(titles().last()).toBeFocused();
	// The draft is named after the row it would become, so it never shares a saved row's name.
	await expect(titles().last()).toHaveAccessibleName(`Title: ${(await rows.count()) + 1}`);
	await expect(add).toBeDisabled();
	await prompts().last().fill('Wide blue sun hat');
	await add.click();
	await expect(titles().last()).toHaveValue('Wide blue sun hat');
	await rows.last().getByRole('button', { name: 'Move up', exact: true }).click();
	await expect(titles().nth(3)).toHaveValue('Wide blue sun hat');
	await expect(rows.nth(3).locator(':focus')).toHaveCount(1);
	await rows.first().getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(titles().first()).toHaveValue('hood');
	await suggestions().getByRole('button', { name: 'Restore defaults', exact: true }).click();
	await expect(titles().first()).toHaveValue('iron knight helmet');
	await expect(titles()).toHaveCount(4);
	await titles().first().fill('Saved helmet');
	await titles().first().press('Tab');
	await controlAt('Character', 'character-model');
	await titles().first().fill('Saved look');
	await titles().first().press('Tab');
	await controlAt('Item', 'item-method');
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(settings).toHaveCount(0);
	await openSettings();
	await assertChoices(true);
	await page.reload();
	await openSettings();
	await assertChoices(true);
	const second = await page.context().newPage();
	await second.setViewportSize({ width: 1280, height: 800 });
	await openStudio(second, '/#/');
	await openSettings(second);
	await assertChoices(true, second);
	await controlAt('Item', 'suggestion-profile', second);
	await expect(titles(second).first()).toHaveValue('Saved helmet');
	await controlAt('Item', 'suggestion-profile');
	await settings.getByRole('button', { name: 'Reset this page', exact: true }).click();
	await page
		.getByRole('alertdialog', { name: 'Reset Item settings?' })
		.getByRole('button', { name: 'Reset this page', exact: true })
		.click();
	await expect(modelPicker(settings)).toHaveAttribute('value', 'automatic');
	await expect(modelPicker(sheet(second))).toHaveAttribute('value', 'automatic');
	await expect(titles(second).first()).toHaveValue('iron knight helmet');
	await picker.selectOption('item.hair');
	await expect(titles().first()).toHaveValue('short spiky hair');
	await second.close();
	await expect(await controlAt('Character', 'character-model')).toHaveAttribute('value', 'pro');
	await expect(titles().first()).toHaveValue('Saved look');
	const frame = await controlAt('Character', 'custom-frame');
	await frame.fill('72');
	await frame.press('Tab');
	await expect(settings.getByRole('alert')).toHaveText(/Choose Automatic or a custom frame/);
	await expect(frame).toHaveValue('112');
	const body = settings.getByRole('spinbutton', { name: 'Body size' });
	await body.fill('66');
	await body.press('Tab');
	await expect(settings.getByRole('alert')).toContainText('4 px steps');
	await settings.getByRole('button', { name: 'Reset all settings…', exact: true }).click();
	await page
		.getByRole('alertdialog', { name: 'Reset all settings?' })
		.getByRole('button', { name: 'Reset settings', exact: true })
		.click();
	await expect(settings.getByRole('alert').filter({ hasText: '4 px steps' })).toHaveCount(0);
	await expect(titles().first()).not.toHaveValue('Saved look');
	await assertChoices(false);
});

test('AI apps leads with a download and Open for this computer, and says why when it has none', async ({
	page
}, info) => {
	const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	const base = 'https://github.com/Shilo/PixelDoll/releases/download/desktop-v1.2.0/';
	const entry = (url: string, download: string) => ({
		version: '1.2.0',
		tag: 'desktop-v1.2.0',
		url: base + url,
		download: base + download,
		signature: 'sig'
	});
	let feed: 'full' | 'broken' | 'missing' | 'linux' = 'broken';
	await page.route('https://pixeldoll.app/releases/desktop.json', (route) =>
		feed === 'linux'
			? route.fulfill({
					headers: { 'Access-Control-Allow-Origin': '*' },
					json: {
						schema: 1,
						platforms: {
							'linux-x86_64': entry('PixelDoll_1.2.0_amd64.deb', 'PixelDoll_1.2.0_amd64.deb')
						}
					}
				})
			: feed === 'full'
				? route.fulfill({
						headers: { 'Access-Control-Allow-Origin': '*' },
						json: {
							schema: 1,
							platforms: {
								'windows-x86_64': entry(
									'PixelDoll_1.2.0_x64-setup.exe',
									'PixelDoll_1.2.0_x64-setup.exe'
								),
								'macos-aarch64': entry(
									'PixelDoll_1.2.0_universal.app.tar.gz',
									'PixelDoll_1.2.0_universal.dmg'
								),
								'macos-x86_64': entry(
									'PixelDoll_1.2.0_universal.app.tar.gz',
									'PixelDoll_1.2.0_universal.dmg'
								),
								'linux-x86_64': entry('PixelDoll_1.2.0_amd64.deb', 'PixelDoll_1.2.0_amd64.deb')
							}
						}
					})
				: route.fulfill({
						status: feed === 'missing' ? 404 : 500,
						headers: { 'Access-Control-Allow-Origin': '*' }
					})
	);
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.locale', 'en');
		// Windows unless a step picks another system, whatever system runs the test.
		const agent =
			sessionStorage.getItem('test.userAgent') ??
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
		Object.defineProperty(navigator, 'userAgent', { get: () => agent });
		// Chromium also reports the real processor here, which would leak the test machine's into the faked system.
		Object.defineProperty(navigator, 'userAgentData', { get: () => undefined });
	});
	await openStudio(page, dev);
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	const openAiApps = async () => {
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page.getByRole('button', { name: 'Settings…', exact: true }).click();
		await settings
			.getByRole('navigation', { name: 'Settings', exact: true })
			.getByRole('button', { name: 'AI apps', exact: true })
			.click();
	};
	const closeSettings = () => page.keyboard.press('Escape');
	const download = (name: string) => settings.getByRole('link', { name, exact: true });
	const open = settings.getByRole('link', { name: 'Open PixelDoll Desktop', exact: true });

	// A failed feed still offers Open to people who installed it, and retries in place.
	await openAiApps();
	await expect(settings.getByText('PixelDoll couldn’t load desktop downloads.')).toBeVisible();
	await expect(open).toHaveAttribute('href', 'pixeldoll://open');
	await expect(
		settings.getByRole('link', { name: 'View releases on GitHub', exact: true })
	).toHaveAttribute('href', 'https://github.com/Shilo/PixelDoll/releases');
	feed = 'full';
	await settings.getByRole('button', { name: 'Try again', exact: true }).click();
	const windows = download('Download for Windows');
	await expect(windows).toHaveAttribute('href', base + 'PixelDoll_1.2.0_x64-setup.exe');
	// Try again leaves while it checks; keyboard focus lands on the download that replaces it.
	await expect(windows).toBeFocused();
	await expect(windows).not.toHaveAttribute('target', /./);
	await expect(settings.getByText('Version 1.2.0', { exact: true })).toBeVisible();
	await expect(
		settings.getByRole('link', { name: 'Other downloads', exact: true })
	).toHaveAttribute('href', 'https://github.com/Shilo/PixelDoll/releases/tag/desktop-v1.2.0');
	// The download and Open come first, right after the description, before the browser-tab option.
	const order = await settings.locator('.ai-apps').evaluate((root) =>
		[...root.querySelectorAll('p, a, label, button')]
			.filter((el) => (el as HTMLElement).offsetParent)
			.map((el) => el.textContent!.trim())
			.filter(Boolean)
	);
	expect(order.slice(0, 3)).toEqual([
		expect.stringContaining('connect to PixelDoll Desktop'),
		expect.stringContaining('Download for Windows'),
		expect.stringContaining('Open PixelDoll Desktop')
	]);
	await closeSettings();

	// Each desktop system gets its own installer; a phone gets the list of systems and no download.
	for (const [agent, name, file] of [
		[
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
			'Download for Mac',
			'PixelDoll_1.2.0_universal.dmg'
		],
		['Mozilla/5.0 (X11; Linux x86_64)', 'Download for Linux (.deb)', 'PixelDoll_1.2.0_amd64.deb'],
		['Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile', '', '']
	]) {
		await page.evaluate((value) => sessionStorage.setItem('test.userAgent', value), agent);
		await reloadStudio(page);
		await openAiApps();
		if (name) {
			await expect(download(name)).toHaveAttribute('href', base + file);
			await expect(open).toBeVisible();
		} else {
			await expect(
				settings.getByText('PixelDoll Desktop runs on Windows, Mac and Linux computers.')
			).toBeVisible();
			await expect(settings.getByRole('link', { name: /^Download for/ })).toHaveCount(0);
			await expect(open).toHaveCount(0);
		}
		await closeSettings();
	}

	// Before any desktop release there is nothing to download or open: it says so plainly instead of failing.
	await page.evaluate(() => sessionStorage.removeItem('test.userAgent'));
	feed = 'missing';
	await reloadStudio(page);
	await openAiApps();
	await expect(
		settings.getByText('PixelDoll Desktop isn’t available to download yet.')
	).toBeVisible();
	await expect(settings.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
	await expect(open).toHaveCount(0);
	await expect(settings.getByRole('link', { name: 'Install help', exact: true })).toHaveCount(0);

	// A release without an installer for this computer says so and points to the release's other files; a retry that
	// finds it puts keyboard focus there.
	feed = 'broken';
	await reloadStudio(page);
	await openAiApps();
	await expect(settings.getByText('PixelDoll couldn’t load desktop downloads.')).toBeVisible();
	feed = 'linux';
	await settings.getByRole('button', { name: 'Try again', exact: true }).click();
	await expect(
		settings.getByText('No PixelDoll Desktop installer is available for this computer yet.')
	).toBeVisible();
	await expect(settings.getByRole('link', { name: /^Download for/ })).toHaveCount(0);
	const others = settings.getByRole('link', { name: 'Other downloads', exact: true });
	await expect(others).toHaveAttribute('href', 'https://github.com/Shilo/PixelDoll/releases');
	await expect(others).toBeFocused();
	// Nothing for this computer is installed, so there is nothing to open (the user's report: an Open that did nothing).
	await expect(open).toHaveCount(0);
	await closeSettings();
	// More leads to the same page from its own row.
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Get PixelDoll Desktop…', exact: true }).click();
	await expect(
		settings
			.getByRole('navigation', { name: 'Settings', exact: true })
			.getByRole('button', { name: 'AI apps', exact: true })
	).toHaveAttribute('aria-current', /.+/);
});

test('Settings resets restore only their scope, keep work and the PixelLab key, and disable at defaults', async ({
	page
}, info) => {
	const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	const longPlan = 'EnterpriseWorkspace'.repeat(8);
	await page.route('https://pixeldoll.app/releases/desktop.json', (route) =>
		route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' } })
	);
	await page.route('https://api.pixellab.ai/v2/balance', (route) =>
		route.fulfill({
			json: {
				subscription: {
					type: 'generations',
					status: 'active',
					plan: longPlan,
					generations: 5,
					total: 10
				},
				credits: { usd: 0 }
			}
		})
	);
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixeldoll.theme', 'light');
		localStorage.setItem('pixeldoll.locale', 'en');
		localStorage.setItem('pixeldoll.developerMode', '1');
		localStorage.setItem('pixeldoll.wardrobe.hideShared', '1');
		localStorage.setItem('pixeldoll.wardrobe.showDemo', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-settings-reset');
	});
	await openStudio(page, dev);
	const character = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		const exportPath = '/src/lib/store/export-settings.ts';
		const wardrobePath = '/src/studio/wardrobeVisibility.svelte.ts';
		const state = await import(statePath);
		const exports = await import(exportPath);
		await state.copyDemo();
		(await import(wardrobePath)).setSharedItemsHiddenForCharacter(state.doc.id, true);
		await exports.saveExportSetting({ engine: 'unity' });
		await exports.saveExportSetting({ dressedCharacterSheets: true });
		await exports.saveExportSetting({ actionLayers: true });
		await exports.saveExportSetting({ animation: 'walk', playOnce: true });
		return state.doc.id as string;
	});
	const saved = () =>
		page.evaluate(async (id) => {
			const exportPath = '/src/lib/store/export-settings.ts';
			const dbPath = '/src/lib/store/db.ts';
			return {
				keptKey: localStorage.getItem('pixellabApiKey') === 'synthetic-settings-reset',
				keptCharacter: Boolean(await (await import(dbPath)).get('projects', id)),
				theme: document.documentElement.dataset.theme,
				language: localStorage.getItem('pixeldoll.locale'),
				hideShared: localStorage.getItem('pixeldoll.wardrobe.hideShared'),
				hideCurrent: localStorage.getItem(`pixeldoll.wardrobe.hideShared:${id}`),
				showDemo: localStorage.getItem('pixeldoll.wardrobe.showDemo'),
				developer: localStorage.getItem('pixeldoll.developerMode'),
				exports: await (await import(exportPath)).readExportSettings()
			};
		}, character);
	const changed = {
		keptKey: true,
		keptCharacter: true,
		theme: 'light',
		language: 'en',
		hideShared: '1',
		hideCurrent: '1',
		showDemo: '1',
		developer: '1',
		exports: {
			engine: 'unity',
			dressedCharacterSheets: true,
			actionLayers: true,
			playOnce: ['walk']
		}
	};
	const defaults = {
		general: { theme: 'dark', language: null },
		wardrobe: { hideShared: null, hideCurrent: null, showDemo: null },
		developer: { developer: null },
		export: {
			exports: {
				engine: 'generic',
				dressedCharacterSheets: false,
				actionLayers: false,
				playOnce: []
			}
		}
	};
	const allDefaults = {
		...changed,
		...defaults.general,
		...defaults.wardrobe,
		...defaults.developer,
		...defaults.export
	};
	expect(await saved()).toEqual(changed);

	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await expect(page.locator('[data-ai-apps-help]')).toHaveCount(0);
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	const nav = settings.getByRole('navigation', { name: 'Settings', exact: true });
	// The Settings destination remains discoverable without a compatible browser assistant.
	await expect(nav.getByRole('button', { name: 'AI apps', exact: true })).toHaveCount(1);
	const pageReset = settings.getByRole('button', { name: 'Reset this page', exact: true });
	// Reset all is the last row of the index at every size, never a header button.
	const resetAll = settings.getByRole('button', { name: 'Reset all settings…', exact: true });
	const search = settings.getByRole('searchbox', { name: 'Search settings', exact: true });
	await expect(search).toBeFocused();
	const focusInPanel = () =>
		page.evaluate(() => Boolean(document.activeElement?.closest('.settings-content')));
	const height = (selector: string) =>
		settings
			.locator(selector)
			.first()
			.evaluate((element) => element.getBoundingClientRect().height);
	const fits = async (section: string) => {
		await expect
			.poll(
				() =>
					settings
						.locator('.sheet-body, .settings-panel')
						.evaluateAll((panes) =>
							Math.max(
								...panes
									.filter((pane) => getComputedStyle(pane).overflowX !== 'visible')
									.map((pane) => pane.scrollWidth - pane.clientWidth)
							)
						),
				{ message: `${section} must fit the Settings pane` }
			)
			.toBe(0);
	};
	const scoped = [
		['Wardrobe', 'wardrobe'],
		['Developer', 'developer'],
		['Export', 'export'],
		['Appearance', 'general']
	] as const;

	// Every page keeps one dialog, header and panel heading size, whether or not it has a Reset.
	await page.setViewportSize({ width: 660, height: 600 });
	const sizes = new Set<string>();
	for (const name of [
		'PixelLab',
		'AI apps',
		'Appearance',
		'Wardrobe',
		'Export',
		'Library',
		'Trash',
		'Developer',
		'About'
	]) {
		await nav.getByRole('button', { name, exact: true }).click();
		await expect(settings.getByRole('heading', { name, exact: true, level: 3 })).toBeVisible();
		if (name === 'PixelLab')
			await expect(settings.getByText(longPlan, { exact: true })).toBeVisible();
		if (name === 'AI apps') {
			await expect(settings.getByRole('link', { name: /^Download for/ })).toHaveCount(0);
			await expect(
				settings.getByText('Use PixelDoll to list my characters', { exact: false })
			).toHaveCount(0);
		}
		if (name === 'Export')
			await expect(settings.getByRole('combobox', { name: 'Default export target' })).toBeVisible();
		await fits(name);
		const resettable = scoped.some(([label]) => label === name);
		await expect(pageReset).toHaveCount(resettable ? 1 : 0);
		if (resettable) await expect(pageReset).toBeEnabled();
		await expect(resetAll).toBeEnabled();
		sizes.add(
			`${await settings.evaluate((dialog) => dialog.getBoundingClientRect().height)}/${await height('.sheet-head')}/${await height('.settings-panel-heading')}`
		);
	}
	expect([...sizes]).toHaveLength(1);
	// A long page scrolls on its own and leaves the index in place.
	await nav.getByRole('button', { name: 'Move', exact: true }).click();
	const navTop = () => nav.evaluate((element) => element.getBoundingClientRect().top);
	const indexTop = await navTop();
	const panelScroll = await settings
		.locator('.settings-panel')
		.evaluate((panel) => (panel.scrollTo(0, panel.scrollHeight), panel.scrollTop));
	expect(panelScroll).toBeGreaterThan(0);
	expect(await navTop()).toBe(indexTop);
	await page.setViewportSize({ width: 1280, height: 800 });

	// Each page Reset changes only its own preferences, then stays in place but disabled.
	let expected: Record<string, unknown> = { ...changed };
	for (const [name, scope] of scoped) {
		await nav.getByRole('button', { name, exact: true }).click();
		await pageReset.click();
		const confirmation = page.getByRole('alertdialog', { name: `Reset ${name} settings?` });
		await confirmation.getByRole('button', { name: 'Reset this page', exact: true }).click();
		await expect(confirmation).toHaveCount(0);
		await expect(pageReset).toBeDisabled();
		expect(await focusInPanel()).toBe(true);
		expected = { ...expected, ...defaults[scope] };
		await expect.poll(saved).toEqual(expected);
	}
	expect(expected).toEqual(allDefaults);
	await expect(resetAll).toBeDisabled();
	await search.fill('reset');
	const resetResult = settings.getByRole('button', {
		name: 'Reset all settings…',
		exact: true
	});
	await expect(resetResult).toBeDisabled();
	// The item fitting default is found by its choices' names and by everyday words for gear.
	for (const word of ['redraw', 'reuse', 'weapon', 'gear', 'sword', 'armor']) {
		await search.fill(word);
		await expect(
			settings.locator('.search-result').filter({ hasText: 'Adding items to moves' })
		).toHaveCount(1);
	}
	await search.fill('');
	await nav.getByRole('button', { name: 'Wardrobe', exact: true }).click();
	await page.evaluate(async () => {
		const wardrobePath = '/src/studio/wardrobeVisibility.svelte.ts';
		(await import(wardrobePath)).setSharedItemsHiddenForCharacter('rig-inactive', true);
	});
	await expect(pageReset).toBeDisabled();
	await expect(resetAll).toBeEnabled();
	await nav.getByRole('button', { name: 'Appearance', exact: true }).click();

	// Choosing a language explicitly, even the detected one, is a saved preference that Reset clears.
	await page.evaluate(async () => {
		const i18nPath = '/src/lib/i18n.ts';
		await (await import(i18nPath)).selectLanguage('en');
	});
	await expect(pageReset).toBeEnabled();
	await expect(resetAll).toBeEnabled();

	// Export preferences changed while its page is closed re-enable Reset all through Export's change signal.
	await page.evaluate(async () => {
		const i18nPath = '/src/lib/i18n.ts';
		const exportPath = '/src/lib/store/export-settings.ts';
		await (await import(i18nPath)).selectLanguage();
		await (await import(exportPath)).saveExportSetting({ engine: 'unity' });
		await (await import(exportPath)).saveExportSetting({ actionLayers: true });
	});
	await expect(pageReset).toBeDisabled();
	await expect(resetAll).toBeEnabled();
	await nav.getByRole('button', { name: 'Export', exact: true }).click();
	await expect(pageReset).toBeEnabled();
	await nav.getByRole('button', { name: 'Appearance', exact: true }).click();
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		const i18nPath = '/src/lib/i18n.ts';
		const developerPath = '/src/studio/developerMode.svelte.ts';
		const wardrobePath = '/src/studio/wardrobeVisibility.svelte.ts';
		const exportPath = '/src/lib/store/export-settings.ts';
		const state = await import(statePath);
		state.setTheme('light');
		await (await import(i18nPath)).selectLanguage('en');
		(await import(developerPath)).setDeveloperMode(true);
		const wardrobe = await import(wardrobePath);
		wardrobe.setSharedItemsHiddenForAll(true);
		wardrobe.setSharedItemsHiddenForCharacter(state.doc.id, true);
		wardrobe.setDemoItemsShown(true);
		const exports = await import(exportPath);
		await exports.saveExportSetting({ dressedCharacterSheets: true });
		await exports.saveExportSetting({ animation: 'walk', playOnce: true });
	});
	await expect.poll(saved).toEqual(changed);
	await expect(pageReset).toBeEnabled();

	await search.fill('reset');
	await resetResult.click();
	const confirmation = page.getByRole('alertdialog', { name: 'Reset all settings?' });
	const cancel = confirmation.getByRole('button', { name: 'Cancel', exact: true });
	await expect(cancel).toBeFocused();
	await cancel.click();
	await expect(confirmation).toHaveCount(0);
	expect(await saved()).toEqual(changed);
	await search.clear();
	await resetAll.click();
	await confirmation.getByRole('button', { name: 'Reset settings', exact: true }).click();
	await expect(confirmation).toHaveCount(0);
	await expect(settings.getByText('Settings reset.', { exact: true })).toBeVisible();
	await expect.poll(saved).toEqual(allDefaults);
	expect(
		await page.evaluate(() => localStorage.getItem('pixeldoll.wardrobe.hideShared:rig-inactive'))
	).toBeNull();
	await expect(resetAll).toBeDisabled();
	await expect(pageReset).toBeDisabled();
	expect(await focusInPanel()).toBe(true);
	const segmented = await settings.getByRole('radiogroup', { name: 'Theme' }).boundingBox();
	const language = await settings
		.getByRole('button', { name: 'Language', exact: true })
		.boundingBox();
	expect(segmented?.height).toBe(language?.height);
	for (const option of await settings
		.getByRole('radiogroup', { name: 'Theme' })
		.getByRole('radio')
		.all()) {
		expect((await option.boundingBox())?.height).toBeGreaterThanOrEqual(44);
	}

	await page.setViewportSize({ width: 320, height: 740 });
	const back = settings.getByRole('button', { name: 'Back to Settings', exact: true });
	const compactPageReset = settings.getByRole('button', {
		name: 'Reset this page…',
		exact: true
	});
	const compactResetAll = settings.getByRole('button', {
		name: 'Reset all settings…',
		exact: true
	});
	const header = settings.locator('.sheet-head');
	await expect(header.getByRole('button', { name: /Reset|Forget PixelLab key/ })).toHaveCount(0);
	await expect(resetAll).toHaveCount(0);
	expect((await back.boundingBox())?.width).toBeGreaterThanOrEqual(44);
	await back.click();
	await expect(compactPageReset).toHaveCount(0);
	await expect(compactResetAll).toBeDisabled();
	await fits('Settings index');
	const compactHeights = new Set([await height('.sheet-head')]);
	for (const name of [
		'PixelLab',
		'Appearance',
		'Wardrobe',
		'Mount',
		'Library',
		'Export',
		'Developer',
		'About'
	]) {
		await nav.getByRole('button', { name, exact: true }).click();
		await fits(name);
		const resettable = ['Appearance', 'Wardrobe', 'Mount', 'Export', 'Developer'].includes(name);
		await expect(header.getByRole('button', { name: /Reset|Forget PixelLab key/ })).toHaveCount(0);
		await expect(compactResetAll).toHaveCount(0);
		await expect(compactPageReset).toHaveCount(resettable ? 1 : 0);
		if (resettable) await expect(compactPageReset).toBeDisabled();
		compactHeights.add(await height('.sheet-head'));
		await back.click();
	}
	expect([...compactHeights]).toHaveLength(1);

	await nav.getByRole('button', { name: 'Appearance', exact: true }).click();
	await settings.getByRole('radio', { name: 'Light', exact: true }).check();
	await page.evaluate(async () => {
		const developerPath = '/src/studio/developerMode.svelte.ts';
		(await import(developerPath)).setDeveloperMode(true);
	});
	const appearanceConfirmation = page.getByRole('alertdialog', {
		name: 'Reset Appearance settings?'
	});
	await expect(compactPageReset).toBeEnabled();
	expect((await compactPageReset.boundingBox())?.height).toBeGreaterThanOrEqual(44);
	await compactPageReset.click();
	await expect(
		appearanceConfirmation.getByRole('button', { name: 'Cancel', exact: true })
	).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(appearanceConfirmation).toHaveCount(0);
	await expect(compactPageReset).toBeFocused();
	await expect.poll(saved).toEqual({ ...allDefaults, theme: 'light', developer: '1' });
	await compactPageReset.click();
	await appearanceConfirmation
		.getByRole('button', { name: 'Reset this page', exact: true })
		.click();
	await expect(compactPageReset).toBeDisabled();
	await expect.poll(saved).toEqual({ ...allDefaults, developer: '1' });
	await back.click();
	await expect(compactResetAll).toBeEnabled();
	expect((await compactResetAll.boundingBox())?.height).toBeGreaterThanOrEqual(44);
	await compactResetAll.click();
	await confirmation.getByRole('button', { name: 'Reset settings', exact: true }).click();
	await expect(compactResetAll).toBeDisabled();
	await expect(settings.getByRole('searchbox', { name: 'Search settings' })).toBeFocused();
	await expect.poll(saved).toEqual(allDefaults);
});

for (const [width, height] of [
	[1440, 900],
	[390, 844]
])
	test.describe(`toast activation ${width}x${height}`, () => {
		test.use({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 });
		test('body dismisses or runs its primary action, while close only dismisses', async ({
			page
		}, info) => {
			const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
			await page.addInitScript(() => {
				localStorage.setItem(
					'pixeldoll.tips',
					'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
				);
			});
			await page.goto(dev);
			const notice = page.locator('.toast'),
				gesture = width < 1000 ? 'tap' : 'click';
			await showNotification(page, 'Dismiss this message', { duration: 0 });
			await expect(notice).toBeVisible();
			await notice
				.getByRole('button', { name: 'Dismiss this message', exact: true })
				[gesture]({ position: { x: 8, y: 8 } });
			await expect(notice).toHaveCount(0);
			await enterStudio(page);
			const offerExport = () =>
				page.evaluate(async () => {
					const path = '/src/studio/state.svelte.ts',
						s = await import(path);
					s.toast('Open export', {
						duration: 0,
						action: () => {
							s.ui.sheet = 'export';
						}
					});
				});
			await offerExport();
			await notice.getByRole('button', { name: 'Dismiss notification' })[gesture]();
			await expect(notice).toHaveCount(0);
			await expect(page.getByRole('dialog')).toHaveCount(0);
			await offerExport();
			await notice.getByRole('button', { name: 'Open export', exact: true })[gesture]();
			const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
			await expect(dialog).toBeVisible();
			await expect(notice).toHaveCount(0);
			// Sheets open on their title.
			await expect(dialog.getByRole('heading', { name: 'Export', exact: true })).toBeFocused();
			await dialog.getByRole('button', { name: 'Close', exact: true })[gesture]();
			await expect(dialog).toHaveCount(0);
		});
	});

test('top notifications fit both themes across desktop, tablet and phone orientations', async ({
	page
}, info) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	await page.goto(dev);
	await expect(page.locator('.customize-action')).toBeEnabled();
	const sizes = [
		[320, 568],
		[390, 844],
		[568, 320],
		[844, 390],
		[768, 1024],
		[1024, 768],
		[1440, 900]
	];
	for (const screen of ['characters', 'studio']) {
		if (screen === 'studio') await enterStudio(page);
		for (const theme of ['dark', 'light']) {
			await page.evaluate(async (theme) => {
				const path = '/src/studio/state.svelte.ts',
					state = await import(path);
				if (state.ui.theme !== theme) state.toggleTheme();
			}, theme);
			for (const [width, height] of sizes) {
				await page.setViewportSize({ width, height });
				for (const tone of ['info', 'warning', 'danger'] as const) {
					// Update the notice in one round trip per layout.
					await page.evaluate(
						async ({ message, options }) => {
							const path = '/src/studio/state.svelte.ts',
								state = await import(path);
							for (const { id } of state.ui.toasts) state.dismissToast(id);
							state.toast(message, options);
						},
						{
							message:
								tone === 'warning'
									? 'Changes made on another tab may take a moment to appear here. Check your work before continuing.'
									: tone === 'danger'
										? 'Could not save your character. Try again.'
										: 'Saved changes',
							options: {
								title: tone === 'warning' ? 'Changes in another tab' : undefined,
								tone,
								duration: 0
							}
						}
					);
					const notice = page.locator('.toast');
					await expect(notice).toBeVisible();
					const measure = () =>
						notice.evaluate((el) => {
							const r = el.getBoundingClientRect(),
								issues: string[] = [];
							if (r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1)
								issues.push('outside viewport');
							// Centered over the stage column: the whole width over a phone sheet or in short landscape (where it
							// wraps less), else the world left of the rail.
							const column = document.querySelector('.sheet-layout, .short-layout')
								? { left: 0, right: innerWidth }
								: document.querySelector('.experience-stage, .cast')!.getBoundingClientRect();
							if (Math.abs(r.left + r.width / 2 - (column.left + column.right) / 2) > 1)
								issues.push('off center');
							if (r.width > 421) issues.push('wider than 420');
							if (el.scrollWidth > el.clientWidth) issues.push('horizontal clipping');
							for (const target of document.querySelectorAll<HTMLElement>(
								'.experience-header,.view-modes,.selection-import,.selection-create,.cast-library>.bu-input,.equipment-modes,.sheet-layout .equipment-rail'
							)) {
								if (!target.getClientRects().length) continue;
								const b = target.getBoundingClientRect();
								if (
									b.width &&
									b.height &&
									b.left < r.right &&
									b.right > r.left &&
									b.top < r.bottom &&
									b.bottom > r.top
								)
									issues.push('covers ' + target.className);
							}
							const card = el.querySelector<HTMLElement>('.bu-toast')!,
								style = getComputedStyle(card);
							const surface = card.getBoundingClientRect(),
								icon = card.querySelector('svg')!.getBoundingClientRect();
							if (Math.abs(icon.top + icon.height / 2 - surface.top - surface.height / 2) > 1)
								issues.push('status icon off center');
							const close = card
								.querySelector('[aria-label="Dismiss notification"]')!
								.getBoundingClientRect();
							if (close.width < 44 || close.height < 44) issues.push('small dismiss target');
							if (card.dataset.tone === 'danger') {
								const button = card.querySelector('.report-problem[data-variant="outline"]');
								const action = button?.getBoundingClientRect();
								const text = card.querySelector('.bu-small > span')!.getBoundingClientRect();
								if (!action || Math.abs(action.left - text.left) > 1 || action.top < text.bottom)
									issues.push('report button off the bottom-left action row');
							}
							if (card.dataset.tone === 'info') {
								const text = document.createRange();
								text.selectNodeContents(card.querySelector('.bu-notice-content')!);
								if (close.left - text.getBoundingClientRect().right > 13)
									issues.push('short message stretches');
							}
							const context = document.createElement('canvas').getContext('2d')!;
							const rgb = (color: string) => {
								context.fillStyle = color;
								context.fillRect(0, 0, 1, 1);
								return [...context.getImageData(0, 0, 1, 1).data];
							};
							const foreground = rgb(style.color),
								background = rgb(style.backgroundColor);
							const luminance = (p: number[]) =>
								p
									.slice(0, 3)
									.map((v) => {
										v /= 255;
										return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
									})
									.reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
							const a = luminance(foreground),
								b = luminance(background),
								contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
							if (background[3] !== 255) issues.push('transparent surface');
							if (contrast < 4.5) issues.push('low text contrast');
							return issues;
						});
					await expect
						.poll(measure, {
							message: `${screen} ${theme} ${tone} ${width}x${height}`
						})
						.toEqual([]);
				}
			}
		}
	}
	expect(errors).toEqual([]);
});

declare global {
	interface Window {
		__queue?: { paused: string | null };
		__studio?: { ui: { selected: string } };
	}
}

async function expectDirectionGrid(page: Page, directions: (string | null)[], columns: number) {
	const grid = page.locator('.all-dirs');
	const cells = grid.locator(':scope > *');
	await expect(cells).toHaveCount(directions.length);
	const boxes = [];
	for (const [i, direction] of directions.entries()) {
		const cell = cells.nth(i);
		await cell.scrollIntoViewIfNeeded();
		if (direction) {
			await expect(
				cell.getByRole('button', {
					name: new RegExp(`^(Enlarge|More options for) .+ facing ${direction}$`, 'i')
				})
			).toBeVisible();
			await expect(cell.locator('canvas')).toHaveCount(1);
		} else {
			await expect(cell).toHaveAttribute('aria-hidden', 'true');
			await expect(cell).toBeEmpty();
		}
		// One snapshot: separate round trips let a still-settling sheet move the grid between reads (seen on the dev server).
		const { box, stage, toolbar, origin } = await cell.evaluate((el) => {
			const rect = (e: Element | null) => {
				const { x, y, width, height } = e!.getBoundingClientRect();
				return { x, y, width, height };
			};
			return {
				box: rect(el),
				stage: rect(document.querySelector('.stage-art')),
				toolbar: rect(document.querySelector('.canvas-bar')),
				origin: rect(el.parentElement)
			};
		});
		expect(box.x).toBeGreaterThanOrEqual(stage.x);
		expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width);
		expect(box.y).toBeGreaterThanOrEqual(stage.y);
		expect(box.y + box.height).toBeLessThanOrEqual(Math.min(stage.y + stage.height, toolbar.y) + 1);
		// The compact Inspect sheet deliberately scrolls. Compare compass geometry
		// in grid coordinates while verifying that every view remains reachable.
		const layout = { ...box, x: box.x - origin.x, y: box.y - origin.y };
		boxes.push(layout);
		if (i % columns) {
			expect(layout.y).toBeCloseTo(boxes[i - 1].y);
			expect(layout.x).toBeGreaterThan(boxes[i - 1].x + boxes[i - 1].width);
		}
		if (i >= columns) {
			expect(layout.x).toBeCloseTo(boxes[i - columns].x);
			expect(layout.y).toBeGreaterThan(boxes[i - columns].y + boxes[i - columns].height);
		}
	}
}

// The production build strips the __queue/__studio hooks and developer rigs, so the dev server checks them directly.
test('dev server: offline pauses the queue, back online resumes it, and Settings hides local test tools', async ({
	page,
	context
}, info) => {
	await context.addInitScript(() => localStorage.setItem('pixeldoll.agentKey', 'off'));
	// Open the Studio first so the app creates its database before the dev rig is added.
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await page.evaluate(
		(format) =>
			new Promise<void>((resolve, reject) => {
				const r = indexedDB.open('pixeldoll');
				r.onerror = () => reject(r.error);
				r.onsuccess = () => {
					const t = r.result.transaction('projects', 'readwrite');
					t.objectStore('projects').put(
						{
							id: 'rig-e2edevrig00',
							savedAt: '',
							manifest: { format, name: 'E2E dev rig' },
							origin: 'dev'
						},
						'rig-e2edevrig00'
					);
					t.oncomplete = () => {
						r.result.close();
						resolve();
					};
					t.onabort = () => reject(t.error);
				};
			}),
		CURRENT_FORMAT
	);
	await reloadStudio(page);
	await page.waitForFunction(() => window.__queue?.paused === null && !!window.__studio);
	await context.setOffline(true);
	await page.locator('.offline-banner', { hasText: 'You’re offline' }).waitFor();
	await page.waitForFunction(() => window.__queue!.paused === 'offline');
	await pickItem(page, 'Wizard hat'); // everything else still works
	expect(await page.evaluate(() => window.__studio!.ui.selected)).toBe('hat_wizard');
	await context.setOffline(false);
	await page.locator('.offline-banner').waitFor({ state: 'detached' });
	await page.waitForFunction(() => window.__queue!.paused === null);
	await page.locator('.project-btn').click();
	const projectMenu = page.locator('#project-menu');
	await expect(projectMenu.getByText('E2E dev rig', { exact: true })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: /^Settings/ }).click();
	await page.getByRole('button', { name: 'Developer', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings' });
	await expect(settings.getByText('E2E dev rig', { exact: true })).toHaveCount(0);
	await settings.getByRole('switch', { name: 'Developer mode' }).check();
	await expect(settings.getByRole('button', { name: 'Local test tools', exact: true })).toHaveCount(
		0
	);
	await expect(settings.getByRole('button', { name: 'E2E dev rig', exact: true })).toHaveCount(0);
});

// The demo tests run the production preview without a key. Each is independent so a slow machine costs one short test,
// not one long chain; the guard records and refuses every paid API call and collects page errors for the final check.
async function demoGuard(context: BrowserContext) {
	const errors: string[] = [],
		unexpectedRequests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		unexpectedRequests.push(
			route.request().method() + ' ' + new URL(route.request().url()).pathname
		);
		await route.abort();
	});
	await context.addInitScript(() => {
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixeldoll.agentKey', 'off');
	});
	context.on('weberror', (e) => {
		errors.push(e.error().message);
		console.log('pageerror', e.error().message);
	});
	context.on('console', (m) => {
		if (m.type() === 'error') console.log('console', m.text());
	});
	return () => {
		assert.deepEqual(errors, []);
		assert.deepEqual(unexpectedRequests, [], 'demo tests must never call the paid API');
	};
}

async function openDemo(page: Page) {
	await openStudio(page, '/#/', { waitUntil: 'networkidle' });
	await page.waitForSelector('.world-actors');
}

const step = (s: string) => console.log('ok', s);

test.describe('Wardrobe favorites', () => {
	test.use({ serviceWorkers: 'block' });
	test('keep their slots and combine with search', async ({ context, page }) => {
		const finish = await demoGuard(context);
		// Below the item threshold, so resizing can change the existing overflow-only search visibility.
		const fixture = JSON.parse(readFileSync('public/fixtures/s2/fixture.json', 'utf8')) as Manifest;
		fixture.items = fixture.items.filter((item) => item.id !== 'sword_steel');
		for (const preset of fixture.presets) delete preset.items.main_hand;
		await page.route(/\/fixtures\/s2\/fixture\.json(?:\?|$)/, (route) =>
			route.fulfill({ json: fixture })
		);
		await openDemo(page);
		const search = page.getByRole('searchbox', { name: 'Search wardrobe' });
		const filter = page.getByRole('button', { name: 'Favorites', exact: true });
		const tiles = page.locator('#wardrobe-list button[data-tile]');
		const hat = page.getByRole('button', { name: /^Wizard hat(,|$)/ });
		const hair = page.getByRole('button', { name: /^Messy brown hair(,|$)/ });
		const tileOrder = () => tiles.evaluateAll((items) => items.map((item) => item.dataset.tile));
		await expect(tiles).toHaveCount(5);
		const original = await tileOrder();

		await expect(search).toBeVisible();
		await expect(filter).toHaveCount(0);
		await hat.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Add to favorites' }).click();
		await page.getByRole('button', { name: 'More options for Messy brown hair' }).click();
		await page.getByRole('menuitem', { name: 'Add to favorites' }).click();
		await expect(hat).toHaveAccessibleName(/favorite/);
		await expect(hat).toHaveAttribute('aria-pressed', 'false');
		expect(await tileOrder()).toEqual(original);

		await reloadStudio(page);
		await expect(filter).toBeVisible();
		await expect(filter).toHaveText('');
		const idleColor = await filter.evaluate((button) => getComputedStyle(button).color);
		const idleBackground = await filter.evaluate(
			(button) => getComputedStyle(button).backgroundColor
		);
		await filter.hover();
		await expect(filter).not.toHaveCSS('background-color', idleBackground);
		await expect(filter).toHaveCSS('background-clip', 'padding-box');
		expect(await tileOrder()).toEqual(original);
		await filter.click();
		await expect(filter).toHaveAttribute('aria-pressed', 'true');
		await expect(filter).toHaveCSS('color', idleColor);
		await expect(filter).not.toHaveCSS('background-color', idleBackground);
		await expect(filter).toHaveCSS('background-clip', 'border-box');
		await expect(search).toHaveAttribute('placeholder', 'Search favorites (2)');
		await expect(tiles).toHaveCount(2);
		await expect(section(page, 'Head')).toBeVisible();
		await expect(section(page, 'Hair')).toBeVisible();
		await section(page, 'Head').getByRole('button', { name: 'Head', exact: true }).hover();
		await expect(
			section(page, 'Head').getByRole('button', { name: 'New head item', exact: true })
		).toBeVisible();
		const headHeader = section(page, 'Head').getByRole('button', { name: 'Head', exact: true });
		const headCount = headHeader.locator('.bu-section-count [aria-hidden]');
		const headBox = (await headHeader.boundingBox())!;
		const countBox = (await headCount.boundingBox())!;
		expect(headBox.x + headBox.width - countBox.x - countBox.width).toBeGreaterThanOrEqual(8);
		await search.fill('wizard');
		await expect(hair).toHaveCount(0);
		await expect(search).toHaveAttribute('placeholder', 'Search favorites (2)');
		const clear = page.getByRole('button', { name: 'Clear search', exact: true });
		const inputBox = (await search.boundingBox())!;
		const clearBox = (await clear.boundingBox())!;
		const starBox = (await filter.boundingBox())!;
		expect(clearBox.x + clearBox.width).toBeCloseTo(starBox.x);
		expect(starBox.x + starBox.width).toBeCloseTo(inputBox.x + inputBox.width);
		expect(starBox.y).toBeCloseTo(inputBox.y);
		expect(starBox.height).toBeCloseTo(inputBox.height);
		await clear.click();
		await expect(search).toBeFocused();
		await expect(hair).toBeVisible();
		await search.fill('wizard');
		await search.press('Escape');
		await expect(hair).toBeVisible();

		const viewport = page.viewportSize()!;
		await page.setViewportSize({ width: 320, height: 568 });
		await expect(search).toBeHidden();
		await expect(tiles).toHaveCount(original.length);
		await page.setViewportSize(viewport);
		await expect(filter).toHaveAttribute('aria-pressed', 'true');

		await page.setViewportSize({ width: 1440, height: 2400 });
		await expect(search).toBeVisible();
		await filter.click();
		await expect(search).toHaveCount(0);
		await expect(filter).toHaveCount(0);
		await expect(page.getByRole('tab', { name: 'Wardrobe', exact: true })).toBeFocused();
		await page.setViewportSize(viewport);
		await expect(filter).toBeVisible();
		await filter.click();

		await hat.press('Shift+F10');
		await page.getByRole('menuitem', { name: 'Remove from favorites' }).click();
		await expect(hat).toHaveCount(0);
		await expect(filter).toBeFocused();
		await hair.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Remove from favorites' }).click();
		await expect(page.getByText('No favorites yet')).toBeVisible();
		const showAll = page.getByRole('button', { name: 'Show all', exact: true });
		await expect(showAll).toBeFocused();
		await showAll.click();
		await expect(showAll).toHaveCount(0);
		await expect(filter).toHaveCount(0);
		expect(await tileOrder()).toEqual(original);

		await hat.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Add to favorites' }).click();
		await filter.click();
		await equipmentMode(page, 'Colors');
		await expect(filter).toHaveCount(0);
		await equipmentMode(page, 'Wardrobe');
		await expect(filter).toHaveAttribute('aria-pressed', 'true');
		await hat.click();
		await equipmentMode(page, 'Colors');
		const colors = page.getByRole('searchbox', { name: 'Search colors', exact: true });
		const colorsList = page.locator('.color-sections');
		await colorsList.evaluate((list) => {
			list.style.maxHeight = '80px';
		});
		const colorRail = page.getByRole('navigation', { name: 'Color categories', exact: true });
		const hatColor = colorRail.getByRole('button', { name: 'Wizard hat', exact: true });
		const vestColor = colorRail.getByRole('button', { name: 'Leather vest', exact: true });
		await expect(filter).toHaveAttribute('aria-pressed', 'true');
		await expect(colors).toHaveAttribute('placeholder', 'Search favorites (1)');
		await expect(hatColor).toBeVisible();
		await expect(vestColor).toHaveCount(0);
		const hatHeader = colorsList.getByRole('button', { name: 'Wizard hat', exact: true });
		await expect(
			colorsList.getByRole('heading', { name: 'Wizard hat', exact: true })
		).toHaveAccessibleDescription('Favorite');
		await hatHeader.click();
		const removeFavorite = page.getByRole('menuitem', { name: 'Remove from favorites' });
		await expect(removeFavorite).toBeVisible();
		const menuRow = (await removeFavorite.boundingBox())!;
		const menuStar = (await removeFavorite.locator('svg').boundingBox())!;
		expect(menuStar.x).toBeLessThan(menuRow.x + menuRow.width / 4);
		await removeFavorite.press('Escape');
		await expect(hatHeader).toBeFocused();

		await hatHeader.click({ button: 'right' });
		await expect(removeFavorite).toBeVisible();
		await removeFavorite.press('Escape');
		await expect(hatHeader).toBeFocused();

		await hatHeader.press('Shift+F10');
		await expect(removeFavorite).toBeVisible();
		await removeFavorite.press('Escape');
		await expect(hatHeader).toBeFocused();

		const headerBox = (await hatHeader.boundingBox())!;
		const touch = await context.newCDPSession(page);
		const menu = page.locator('[role="menu"][aria-label="Actions for Wizard hat"]');
		await menu.evaluate((element) => {
			element.setAttribute('data-test-opens', '0');
			element.addEventListener('beforetoggle', (event) => {
				if ((event as ToggleEvent).newState === 'open') {
					const count = Number(element.getAttribute('data-test-opens'));
					element.setAttribute('data-test-opens', String(count + 1));
				}
			});
		});
		const point = { x: headerBox.x + headerBox.width / 2, y: headerBox.y + headerBox.height / 2 };
		await touch.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [point]
		});
		try {
			await expect(removeFavorite).toBeVisible();
		} finally {
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		}
		await expect(removeFavorite).toBeVisible();
		await expect(menu).toHaveAttribute('data-test-opens', '1');
		await removeFavorite.press('Escape');
		await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
		try {
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ ...point, y: point.y - 45 }]
			});
		} finally {
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await touch.detach();
		}
		await expect.poll(() => colorsList.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
		await expect(menu).toHaveAttribute('data-test-opens', '1');
		await filter.click();

		// The rail only navigates: an item's menu, Favorites included, is on its section header.
		await colorsList
			.getByRole('button', { name: 'Leather vest', exact: true })
			.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Add to favorites' }).click();
		await filter.click();
		await expect(colors).toHaveAttribute('placeholder', 'Search favorites (2)');
		await expect(vestColor).toBeVisible();
		await hatHeader.press('Shift+F10');
		await page.getByRole('menuitem', { name: 'Remove from favorites' }).click();
		await expect(hatColor).toHaveCount(0);
		await expect(filter).toBeFocused();
		await expect(colors).toHaveAttribute('placeholder', 'Search favorites (1)');

		await equipmentMode(page, 'Wardrobe');
		await expect(filter).toHaveAttribute('aria-pressed', 'true');
		await expect(search).toHaveAttribute('placeholder', 'Search favorites (1)');
		await expect(page.getByRole('button', { name: /^Leather vest,.*favorite/i })).toBeVisible();
		await expect(hat).toHaveCount(0);
		// The usual reload helper selects Head, which this saved shortlist hides.
		await page.reload();
		const customize = page.locator('.customize-action');
		await expect(customize.or(page.locator('.experience-stage'))).toBeVisible();
		if (await customize.count()) await customize.click();
		await equipmentMode(page, 'Wardrobe');
		await expect(filter).toHaveAttribute('aria-pressed', 'true');
		await expect(search).toHaveAttribute('placeholder', 'Search favorites (1)');

		await equipmentMode(page, 'Colors');
		await colorsList.evaluate((list) => {
			list.style.maxHeight = '80px';
		});
		await expect(filter).toHaveAttribute('aria-pressed', 'true');
		await filter.click();
		await equipmentMode(page, 'Wardrobe');
		await expect(filter).toHaveAttribute('aria-pressed', 'false');
		expect(await tileOrder()).toEqual(original);
		finish();
	});
});

test('studio demo: list search appears only when a panel overflows and filters without reordering', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await openDemo(page);

	// Wardrobe already has more rows than a glance, so its field shows without help.
	const wardrobe = page.getByRole('searchbox', { name: 'Search wardrobe', exact: true });
	await expect(wardrobe).toBeVisible();
	const wardrobeTotal = await page.locator('#wardrobe-list .item-tile[data-tile]').count();
	expect(wardrobeTotal).toBeGreaterThan(1);
	await expect(wardrobe).toHaveAttribute('placeholder', `Search (${wardrobeTotal})`);
	await wardrobe.fill('wizard');
	await expect(page.getByRole('button', { name: /^Wizard hat(,|$)/ })).toHaveCount(1);
	await expect(page.getByRole('button', { name: /^Steel helmet(,|$)/ })).toHaveCount(0);
	await expect(section(page, 'Head')).toBeVisible();
	// A category word keeps every item in that category.
	await wardrobe.fill('head');
	await expect(page.getByRole('button', { name: /^Wizard hat(,|$)/ })).toHaveCount(1);
	await expect(page.getByRole('button', { name: /^Steel helmet(,|$)/ })).toHaveCount(1);
	await wardrobe.fill('nothing matches this');
	await expect(page.getByText('No matching items', { exact: true })).toBeVisible();
	await expect(wardrobe).toHaveAttribute('placeholder', `Search (${wardrobeTotal})`);
	await page.getByRole('button', { name: 'Clear search', exact: true }).click();
	await expect(wardrobe).toHaveValue('');
	await expect(page.getByRole('button', { name: /^Wizard hat(,|$)/ })).toHaveCount(1);
	await expect(page.getByRole('button', { name: /^Steel helmet(,|$)/ })).toHaveCount(1);
	// Filtering narrows the list in place; it never reorders the categories that remain.
	const groupKeys = () =>
		page
			.locator('#wardrobe-list section[data-group]')
			.evaluateAll((sections) => sections.map((section) => section.getAttribute('data-group')));
	const fullOrder = await groupKeys();
	await wardrobe.fill('e');
	const shownOrder = await groupKeys();
	const positions = shownOrder.map((key) => fullOrder.indexOf(key!));
	expect(positions).toEqual([...positions].sort((a, b) => a - b));
	// A matching hidden slot stays under Not shown and is counted in the result summary.
	const hiddenName = (await page.locator('.not-shown-slot').first().getAttribute('aria-label'))
		?.replace(/^Show /, '')
		.trim();
	expect(hiddenName).toBeTruthy();
	await wardrobe.fill(hiddenName!);
	await expect(page.locator('.not-shown-toggle')).toBeVisible();
	await expect(page.locator('.list-search .sr')).toHaveText(/^1 of \d+$/);
	await page.getByRole('button', { name: 'Clear search', exact: true }).click();

	// Short panels stay uncluttered until their content scrolls.
	for (const [tab, label, rows, query, kept, hidden] of [
		[
			'Outfits',
			'Search outfits',
			'[data-trail="outfits.apply"]',
			'base',
			'^Base only',
			'^Adventurer'
		],
		['Moves', 'Search moves', '.move-row', 'walk', '^Walk', '^Cross punch']
	] as const) {
		await equipmentMode(page, tab);
		const search = page.getByRole('searchbox', { name: label, exact: true });
		await expect(search).toHaveCount(0);
		const list = page.locator('.panel-stack > .panel-list');
		await list.evaluate((element) => {
			(element as HTMLElement).style.maxHeight = '40px';
		});
		await expect(search).toBeVisible();
		const total = await list.locator(rows).count();
		expect(total).toBeGreaterThan(1);
		await expect(search).toHaveAttribute('placeholder', `Search (${total})`);
		await search.fill(query);
		await expect(list.getByRole('button', { name: new RegExp(kept) })).toHaveCount(1);
		await expect(list.getByRole('button', { name: new RegExp(hidden) })).toHaveCount(0);
		await expect(search).toHaveAttribute('placeholder', `Search (${total})`);
		await search.press('Escape');
		await expect(search).toHaveValue('');
	}

	await equipmentMode(page, 'Colors');
	const colors = page.getByRole('searchbox', { name: 'Search colors', exact: true });
	await page.locator('.color-panes > .section-list').evaluate((list) => {
		(list as HTMLElement).style.maxHeight = '80px';
	});
	await expect(colors).toBeVisible();
	const colorTotal = await page.locator('.color-sections [data-owner]').count();
	expect(colorTotal).toBeGreaterThan(1);
	await expect(colors).toHaveAttribute('placeholder', `Search (${colorTotal})`);
	await colors.fill('helmet');
	await expect(page.getByRole('heading', { name: 'Steel helmet', exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Leather vest', exact: true })).toHaveCount(0);
	// A material label finds the item whose colors can change that material.
	await colors.fill('metal');
	await expect(page.getByRole('heading', { name: 'Steel helmet', exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Red cape', exact: true })).toHaveCount(0);
	await colors.fill('nothing matches this');
	await expect(page.getByText('No matching colors', { exact: true })).toBeVisible();
	await expect(colors).toHaveAttribute('placeholder', `Search (${colorTotal})`);
	await colors.fill('');

	// An empty States list has nothing to search.
	await equipmentMode(page, 'States');
	await expect(page.getByRole('searchbox', { name: 'Search states', exact: true })).toHaveCount(0);

	await finish();
});

test('dev server: a saved item moves between slots by mouse, keyboard menu and touch', async ({
	context,
	page
}, info) => {
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		await (await import(path)).copyDemo();
	});
	const tile = page.locator('[data-tile="hat_wizard"]');
	const rail = (slot: string) => page.locator(`[data-rail="${slot}"]`);
	const preview = page.locator('.slot-drag-preview');
	const at = (slot: string) => page.locator(`section[data-group="${slot}"]`).locator(tile);
	const center = async (element: Locator) => {
		const box = (await element.boundingBox())!;
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};

	await equipmentGroup(page, 'Head');
	await tile.scrollIntoViewIfNeeded();
	await tile.click();
	await expect(tile).toHaveAttribute('aria-pressed', 'true');
	await rail('face_acc').scrollIntoViewIfNeeded();
	const start = await center(tile);
	const face = await center(rail('face_acc'));
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(face.x, face.y, { steps: 6 });
	await expect(preview.getByRole('img', { includeHidden: true })).toHaveCount(1);
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await expect(preview).not.toBeVisible();
	await expect(at('head')).toHaveAttribute('aria-pressed', 'true');
	const blocked = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		const dbPath = '/src/lib/store/db.ts';
		const { doc, flushSave, moveItemToSlot } = await import(statePath);
		const db = await import(dbPath);
		await flushSave();
		const transaction = IDBDatabase.prototype.transaction;
		IDBDatabase.prototype.transaction = function (stores, mode, options) {
			if (stores === 'projects' && mode === 'readwrite') {
				IDBDatabase.prototype.transaction = transaction;
				transaction
					.call(this, 'projects', 'readwrite')
					.objectStore('projects')
					.put(
						{
							id: 'studio-move',
							projectId: doc.id,
							spec: { id: 'cast', frames: 8, items: ['hat_wizard'], seed: 1 }
						},
						'studio-move'
					);
			}
			return transaction.call(this, stores, mode, options);
		};
		try {
			return await moveItemToSlot('hat_wizard', 'face_acc');
		} finally {
			IDBDatabase.prototype.transaction = transaction;
			await db.del('projects', 'studio-move');
		}
	});
	expect(blocked).toBe(false);
	await expect(
		page.getByText('Finish or discard the related generation before moving this item.')
	).toBeVisible();
	await expect(at('head')).toHaveAttribute('aria-pressed', 'true');
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(face.x, face.y, { steps: 6 });
	const list = page.locator('.equipment-scroll');
	const currentSlot = page.locator('[data-rail][aria-current="true"]');
	const beforeDrop = await list.evaluate((element) => element.scrollTop);
	const slotBeforeDrop = await currentSlot.getAttribute('data-rail');
	expect(slotBeforeDrop).not.toBe('face_acc');
	await page.mouse.up();
	await expect(at('face_acc')).toHaveAttribute('aria-pressed', 'true');
	await expect(currentSlot).toHaveAttribute('data-rail', slotBeforeDrop!);
	expect(await list.evaluate((element) => element.scrollTop)).toBe(beforeDrop);

	await at('face_acc').focus();
	await page.keyboard.press('Shift+F10');
	await expect(page.getByRole('menuitem', { name: 'View and edit…', exact: true })).toBeFocused();
	await page.getByRole('menuitem', { name: 'Move to slot' }).press('Enter');
	const targets = page.getByRole('menu', { name: 'Move to slot' });
	const legs = targets.getByRole('menuitem', { name: 'Legs', exact: true });
	const back = targets.getByRole('menuitem', { name: 'Back to item actions', exact: true });
	await expect(page.getByText(/Existing frames stay where they were drawn/)).toHaveCount(0);
	await expect(targets.getByRole('menuitem', { name: 'Back', exact: true })).toHaveCount(1);
	await page.keyboard.press('End');
	await expect(targets.getByRole('menuitem').last()).toBeFocused();
	await page.keyboard.press('Home');
	await expect(back).toBeFocused();
	await legs.press('Enter');
	await expect(at('legs')).toHaveAttribute('aria-pressed', 'true');
	await expect(at('legs')).toBeFocused();
	// Each move is one history step.
	await expect(page.locator('.header-undo')).toHaveAccessibleName('Undo Move Wizard hat');
	await page.locator('.header-undo').click();
	await expect(at('face_acc')).toHaveAttribute('aria-pressed', 'true');
	await page.locator('.header-redo').click();
	await expect(at('legs')).toHaveAttribute('aria-pressed', 'true');
	await reloadStudio(page);
	await expect(at('legs')).toHaveAttribute('aria-pressed', 'true');

	await page.setViewportSize({ width: 390, height: 844 });
	await equipmentGroup(page, 'Legs');
	await tile.scrollIntoViewIfNeeded();
	await rail('face_acc').scrollIntoViewIfNeeded();
	const source = await center(tile),
		target = await center(rail('face_acc'));
	const session = await context.newCDPSession(page);
	await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
	await page.clock.install();
	await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [source] });
	await page.clock.runFor(300);
	await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [target] });
	await expect(preview).toBeVisible();
	await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect(at('face_acc')).toHaveAttribute('aria-pressed', 'true');
	await reloadStudio(page);
	await expect(at('face_acc')).toHaveAttribute('aria-pressed', 'true');

	// A stopped move holds the items it poses: clicking the busy notice opens that move.
	await page.evaluate(async () => {
		const path = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ path);
		const s = (window as unknown as { __studio: { doc: { id: string } } }).__studio;
		await db.put('projects', 'studio-move', {
			id: 'studio-move',
			status: 'failed',
			error: 'Saved terminal failure',
			progress: { step: 'animate', done: 1, total: 4, recIds: [] },
			projectId: s.doc.id,
			spec: { id: 'cast', action: 'cast', frames: 8, items: ['hat_wizard'], seed: 1 }
		});
	});
	await reloadStudio(page);
	// Work that stopped before this page loaded is announced once.
	const stopped = page.locator('.toast .bu-notice', { hasText: '1 generation stopped' });
	await stopped.getByRole('button', { name: 'Dismiss notification' }).click();
	await expect(stopped).toBeHidden();
	await at('face_acc').focus();
	await page.keyboard.press('Shift+F10');
	await expect(page.getByRole('menuitem', { name: 'View and edit…', exact: true })).toBeFocused();
	await page.getByRole('menuitem', { name: 'Move to slot' }).press('Enter');
	await page.getByRole('menuitem', { name: 'Hair', exact: true }).press('Enter');
	await page
		.locator('.toast .bu-notice', { hasText: 'Finish or discard the related generation' })
		.locator('.bu-notice-activate')
		.click();
	await expect(page.getByRole('dialog', { name: 'New move', exact: true })).toContainText(
		'Saved terminal failure'
	);
	await expect(at('face_acc')).toHaveCount(1);
});

test('studio demo: slots add, rename, show, hide and reorder without changing the drawing', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await openDemo(page);
	// The demo opens on its one-frame Standing, so the stage already holds still.
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	const drawing = async () => {
		// Opening the Head rail and inspecting a slot draw temporary brackets on this same canvas.
		await expect(page.locator('#world-stage')).not.toHaveAttribute('data-gear-mark');
		return page
			.locator('.world-actors')
			.first()
			.evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());
	};
	const before = await drawing();
	const add = page.getByRole('button', { name: 'Add slot', exact: true });
	await expect
		.poll(async () => {
			return add.locator('.bu-rail-label').evaluate((label) => {
				const style = getComputedStyle(label);
				const context = document.createElement('canvas').getContext('2d')!;
				context.font = style.font;
				const ink = context.measureText(label.textContent!);
				const baseline =
					label.getBoundingClientRect().top +
					(parseFloat(style.lineHeight) - ink.fontBoundingBoxAscent - ink.fontBoundingBoxDescent) /
						2 +
					ink.fontBoundingBoxAscent;
				return Math.abs(
					baseline +
						ink.actualBoundingBoxDescent -
						document.querySelector('.playback-bar')!.getBoundingClientRect().bottom
				);
			});
		})
		.toBeLessThanOrEqual(1);
	const addSheet = page.getByRole('dialog', { name: 'Add slot', exact: true });
	const header = (key: string) => page.locator(`[data-slot-button="${key}"]`);
	const menu = page.locator('#slot-menu');
	const shownKeys = () =>
		page
			.locator('#wardrobe-list > section[data-own]')
			.evaluateAll((all) => all.map((entry) => (entry as HTMLElement).dataset.group));
	await expect(page.locator('#wardrobe-list > section[data-own]')).toHaveCount(10);
	const list = page.locator('#wardrobe-list');
	const scroll = () => list.evaluate((element) => element.scrollTop);
	await header('head').click();
	const originalScroll = await scroll();
	await menu.getByRole('menuitem', { name: 'Move down', exact: true }).click();
	await expect.poll(scroll).toBe(originalScroll);
	await expect(page.locator('[data-rail="hair"]')).toHaveAttribute('aria-current', 'true');
	await header('head').click();
	await menu.getByRole('menuitem', { name: 'Move up', exact: true }).click();
	await expect.poll(scroll).toBe(originalScroll);
	await add.click();
	const form = addSheet.getByRole('form', { name: 'Create custom slot' });
	await expect(form.getByRole('textbox', { name: 'Slot name', exact: true })).toBeVisible();
	const createBounds = (await form
		.getByRole('button', { name: 'Create slot', exact: true })
		.boundingBox())!;
	const behaviorBounds = (await form.getByRole('combobox', { name: 'Works like' }).boundingBox())!;
	expect(createBounds.y).toBeGreaterThan(behaviorBounds.y + behaviorBounds.height);
	await addSheet.getByRole('button', { name: 'Show Underwear', exact: true }).click();
	await expect.poll(scroll).toBe(originalScroll);
	await header('underwear').click();
	await menu.getByRole('menuitem', { name: 'Hide slot', exact: true }).click();
	await page.getByRole('button', { name: /^Not shown \d+$/ }).click();
	await expect(page.getByRole('button', { name: 'Show Underwear', exact: true })).toBeVisible();
	await add.click();
	await addSheet.getByRole('radio', { name: 'Star', exact: true }).click();
	await addSheet.getByRole('button', { name: 'Create slot', exact: true }).click();
	const beforeAdd = await scroll();
	await add.click();
	await addSheet.getByRole('button', { name: 'Create slot', exact: true }).click();
	await expect.poll(scroll).toBe(beforeAdd);
	await header('accessory').click();
	await menu.getByRole('menuitem', { name: 'Edit slot…', exact: true }).click();
	const editor = page.getByRole('dialog', { name: 'Accessory', exact: true });
	await expect(editor.getByRole('radio', { name: 'Star', exact: true })).toBeChecked();
	await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Brooch');
	// Every way out of an edited sheet asks before losing the edit; Keep editing returns to it unchanged.
	await editor.getByRole('button', { name: 'Close', exact: true }).click();
	const discard = page.getByRole('alertdialog', { name: 'Discard changes?', exact: true });
	await discard.getByRole('button', { name: 'Keep editing', exact: true }).click();
	await expect(discard).toBeHidden();
	// Escape asks too, however often it is pressed. A check between presses would count as user activity and stop Chromium
	// from forcing the sheet closed.
	for (let press = 0; press < 3; press++) await page.keyboard.press('Escape', { delay: 50 });
	await expect(discard).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(discard).toBeHidden();
	await expect(editor.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Brooch');
	await editor
		.getByRole('combobox', { name: 'Draws above', exact: true })
		.selectOption('torso_outer');
	// Moves with: the joint its items follow in moves without their frames (a plain accessory starts at the neck).
	const joint = editor.getByRole('combobox', { name: 'Moves with', exact: true });
	await expect(joint).toHaveValue('neck');
	await joint.selectOption('head');
	await editor.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(editor).toBeHidden();
	await header('accessory').click();
	await menu.getByRole('menuitem', { name: 'Edit slot…', exact: true }).click();
	const saved = page.getByRole('dialog', { name: 'Brooch', exact: true });
	await expect(saved.getByRole('combobox', { name: 'Moves with', exact: true })).toHaveValue(
		'head'
	);
	await saved.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(saved).toBeHidden();
	await header('accessory').focus();
	await page.keyboard.press('Enter');
	await menu.getByRole('menuitem', { name: 'Move up', exact: true }).click();
	await expect(header('accessory')).toBeFocused();
	const ordered = await shownKeys();
	expect(ordered.indexOf('accessory')).toBe(9);
	expect(await drawing()).toBe(before);
	await reloadStudio(page, { waitUntil: 'networkidle' });
	expect(await shownKeys()).toEqual(ordered);
	await expect(header('accessory')).toHaveAccessibleName('Brooch');
	await expect(header('accessory_2')).toHaveAccessibleName('Accessory 2');
	await equipmentGroup(page, 'Head');
	await header('head').click();
	await expect(menu.getByRole('menuitem', { name: /^Hide slot/ })).toHaveAttribute(
		'aria-disabled',
		'true'
	);
	await expect(menu).toContainText('items');
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	await page.getByRole('button', { name: 'Appearance', exact: true }).click();
	await page.getByRole('radio', { name: 'Light', exact: true }).check();
	await page
		.getByRole('dialog', { name: 'Settings' })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	await page.setViewportSize({ width: 320, height: 568 });
	await equipmentGroup(page, 'Brooch');
	await header('accessory').click();
	await menu.getByRole('menuitem', { name: 'Edit slot…', exact: true }).click();
	const compactEditor = page.getByRole('dialog', { name: 'Brooch', exact: true });
	await expect(compactEditor.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
		'Brooch'
	);
	await expect(
		compactEditor.getByRole('combobox', { name: 'Draws above', exact: true })
	).toHaveValue('torso_outer');
	const compactBounds = await compactEditor.boundingBox();
	expect(compactBounds!.x).toBeGreaterThanOrEqual(0);
	expect(compactBounds!.x + compactBounds!.width).toBeLessThanOrEqual(320);
	await compactEditor.getByRole('button', { name: 'Save', exact: true }).click();
	const heights = await list
		.locator('section[data-own]')
		.evaluateAll((all) => all.map((element) => (element as HTMLElement).offsetHeight));
	expect(new Set(heights).size).toBeGreaterThan(1);
	for (const direction of ['Move up', 'Move down']) {
		await header('main_hand').click();
		const beforeMove = await scroll();
		await menu.getByRole('menuitem', { name: direction, exact: true }).click();
		await expect.poll(scroll).toBe(beforeMove);
	}
	await add.click();
	await page.screenshot({ path: test.info().outputPath('add-slot-320-light.png') });
	await addSheet.getByRole('button', { name: 'Close', exact: true }).click();
	const disclosure = page.getByRole('button', { name: /^Not shown \d+$/ });
	const disclosureHead = list.locator('.not-shown > .bu-section-head');
	const hiddenShortcut = page.getByRole('button', { name: 'Not shown, 7 slots', exact: true });
	const footer = page.locator('.slot-rail-footer');
	await expect(footer.locator('.slot-add')).toHaveCount(1);
	await expect(page.locator('.slot-rail .slot-add')).toHaveCount(0);
	const footerBounds = (await footer.boundingBox())!;
	const addBounds = (await add.boundingBox())!;
	const railBounds = (await page.locator('.slot-rail').boundingBox())!;
	expect(footerBounds.height).toBeGreaterThan(0);
	expect(footerBounds.y + footerBounds.height).toBeLessThanOrEqual(568);
	expect(addBounds.x).toBeGreaterThanOrEqual(0);
	expect(addBounds.x + addBounds.width).toBeLessThanOrEqual(320);
	expect(addBounds.y).toBeGreaterThanOrEqual(railBounds.y + railBounds.height);
	expect(railBounds.height).toBeGreaterThanOrEqual(52);
	await expect(page.locator('.slot-rail-list > li').last().locator('[data-not-shown]')).toHaveCount(
		1
	);
	await page.locator('.slot-rail').evaluate((element) => {
		element.scrollTop = element.scrollHeight;
	});
	expect((await add.boundingBox())!.y).toBe(addBounds.y);
	await hiddenShortcut.click();
	await expect(disclosure).toHaveAccessibleName('Not shown 7');
	await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
	await expect(hiddenShortcut).toBeFocused();
	await expect(hiddenShortcut).toHaveAttribute('aria-current', 'true');
	await expect(disclosure).toHaveAttribute('data-active');
	await expect(disclosure.locator('.bu-section-title')).toHaveCSS(
		'color',
		await hiddenShortcut
			.locator('.bu-rail-label')
			.evaluate((label) => getComputedStyle(label).color)
	);
	await expect(hiddenShortcut).toHaveAttribute('tabindex', '0');
	await expect(page.locator('.slot-rail [aria-current="true"]')).toHaveCount(1);
	await expect(page.locator('.slot-rail [tabindex="0"]')).toHaveCount(1);
	const listY = (await list.boundingBox())!.y;
	const disclosureY = (await disclosure.boundingBox())!.y;
	expect(disclosureY - listY).toBeGreaterThanOrEqual(5);
	await list.evaluate((element) => (element.scrollTop += 16));
	expect(Math.abs((await disclosure.boundingBox())!.y - disclosureY)).toBeLessThanOrEqual(1);
	await disclosure.click();
	await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
	await expect(hiddenShortcut).toHaveAttribute('aria-current', 'true');
	const note = list.locator('.not-shown-note');
	await expect(note).toBeHidden();
	await list.evaluate((element) => {
		element.scrollTop = element.scrollHeight;
	});
	expect(Math.abs((await disclosureHead.boundingBox())!.y - listY)).toBeLessThanOrEqual(1);
	expect(Math.abs((await disclosure.boundingBox())!.y - disclosureY)).toBeLessThanOrEqual(1);
	await expect(disclosure).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
	const reopened = (await disclosure.boundingBox())!;
	expect(Math.abs(reopened.y - disclosureY)).toBeLessThanOrEqual(1);
	expect((await note.boundingBox())!.y).toBeGreaterThanOrEqual(reopened.y + reopened.height);
	await list.evaluate((element) => {
		element.scrollTop = element.querySelector<HTMLElement>(
			'section[data-own]:last-of-type'
		)!.offsetTop;
	});
	await expect(hiddenShortcut).not.toHaveAttribute('aria-current', 'true');
	await expect(page.locator('.slot-rail [data-rail][aria-current="true"]')).toHaveCount(1);
	await list.evaluate((element) => {
		element.scrollTop = element.querySelector<HTMLElement>('.not-shown')!.offsetTop;
	});
	await expect(hiddenShortcut).toHaveAttribute('aria-current', 'true');
	await hiddenShortcut.click();
	await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
	expect(await note.evaluate((element) => element.clientHeight)).toBeLessThanOrEqual(
		await note.evaluate((element) => Math.ceil(parseFloat(getComputedStyle(element).lineHeight)))
	);
	await expect(disclosure.locator('svg').first()).toHaveClass(/lucide-eye-off/);
	await expect(disclosure.locator('svg').last()).toHaveClass(/not-shown-chevron/);
	expect(Math.abs((await disclosureHead.boundingBox())!.y - listY)).toBeLessThanOrEqual(1);
	await expect(disclosure).toHaveJSProperty(
		'offsetWidth',
		await list.locator('.not-shown').evaluate((element) => element.clientWidth)
	);
	await page.screenshot({ path: test.info().outputPath('not-shown-320-light.png') });
	const eyes = list.locator('[data-show-slot]');
	const hiddenCount = await eyes.count();
	for (let remaining = hiddenCount; remaining > 0; remaining--) {
		const restoredKey = await eyes.first().getAttribute('data-show-slot');
		const nextKey = remaining > 1 ? await eyes.nth(1).getAttribute('data-show-slot') : null;
		await eyes.first().click();
		const anchor = remaining > 1 ? disclosure : header(restoredKey!);
		if (remaining > 1) {
			await expect(list.locator(`[data-show-slot="${nextKey}"]`)).toBeFocused();
			await expect(disclosure).toHaveAccessibleName(`Not shown ${remaining - 1}`);
		} else {
			await expect(disclosure).toHaveCount(0);
			await expect(hiddenShortcut).toHaveCount(0);
			await expect(anchor).toBeFocused();
		}
		await expect
			.poll(async () => Math.abs((await anchor.boundingBox())!.y - disclosureY))
			.toBeLessThanOrEqual(1);
	}
	finish();
});

test('studio demo: a custom slot chooses its own Wardrobe icon', async ({ context, page }) => {
	const finish = await demoGuard(context);
	await openDemo(page);
	// The demo opens on its one-frame Standing, so the stage already holds still.
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	await page.getByRole('button', { name: 'Add slot', exact: true }).click();
	const addSheet = page.getByRole('dialog', { name: 'Add slot', exact: true });
	await addSheet.getByRole('textbox', { name: 'Slot name', exact: true }).fill('Wings');
	await addSheet.getByRole('combobox', { name: 'Works like' }).selectOption('back');
	await addSheet.getByRole('button', { name: 'Create slot', exact: true }).click();
	const header = page.locator('[data-slot-button="wings"]');
	await expect(header).toHaveAccessibleName('Wings');
	const iconKey = () => header.locator('.group-icon').getAttribute('data-icon');
	// A new custom category owns the generic tag, not the cape its behavior copies.
	expect(await iconKey()).toBe('tag');
	await header.click();
	await page
		.locator('#slot-menu')
		.getByRole('menuitem', { name: 'Edit slot…', exact: true })
		.click();
	const editor = page.getByRole('dialog', { name: 'Wings', exact: true });
	const icons = editor.getByRole('radiogroup', { name: 'Icon', exact: true });
	await expect(icons.getByRole('radio', { name: 'Tag', exact: true })).toBeChecked();
	const star = icons.getByRole('radio', { name: 'Star', exact: true });
	await star.focus();
	await page.keyboard.press('Space');
	await expect(star).toBeChecked();
	await editor.getByRole('button', { name: 'Save', exact: true }).click();
	const chosen = await iconKey();
	expect(chosen).toBe('star');
	// The category keeps its choice across a reload, and Back still draws its own cape.
	await reloadStudio(page, { waitUntil: 'networkidle' });
	await equipmentGroup(page, 'Wings');
	await expect.poll(iconKey).toBe('star');
	await expect(page.locator('[data-slot-button="back"] .group-icon')).toHaveAttribute(
		'data-icon',
		'back'
	);
	finish();
});

test('studio demo: slot header dragging and not-shown restoration are tolerant and undoable', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await openDemo(page);
	// The demo opens on its one-frame Standing, so the stage already holds still.
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	await page.clock.install();
	const list = page.locator('#wardrobe-list');
	// From the top of the list, Head's header sits under Equipped, clear of the edge where a drag scrolls the list.
	await list.evaluate((element) => element.scrollTo({ top: 0, behavior: 'instant' }));
	const keys = () =>
		list
			.locator('section[data-own]')
			.evaluateAll((all) => all.map((entry) => (entry as HTMLElement).dataset.group));
	const hair = page.locator('[data-slot-button="hair"]');
	const head = page.locator('[data-slot-button="head"]');
	const original = await keys();
	const source = (await hair.boundingBox())!;
	await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
	await expect(hair).toHaveCSS('cursor', /^url\("data:image\/svg\+xml.*\b16 16, grab$/);
	// A drawing the page's security policy blocks silently becomes the system cursor.
	const cursorSizes = await hair.evaluate((element) =>
		Promise.all(
			['grab', 'grabbing', 'aim'].map(async (tool) => {
				const cursor = getComputedStyle(element).getPropertyValue(`--bu-cursor-${tool}`);
				const image = new Image();
				image.src = /url\("(.+)"\)/.exec(cursor)![1];
				await image.decode();
				return [image.naturalWidth, image.naturalHeight];
			})
		)
	);
	expect(cursorSizes).toEqual([
		[32, 32],
		[32, 32],
		[32, 32]
	]);
	await page.mouse.down();
	await page.mouse.move(source.x + source.width / 2 + 2, source.y + source.height / 2 + 2);
	await page.mouse.up();
	await expect(page.locator('#slot-menu')).toBeVisible();
	expect(await keys()).toEqual(original);
	await page.keyboard.press('Escape');
	const target = (await head.boundingBox())!;
	await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
	await page.mouse.down();
	await page.mouse.move(target.x + target.width / 2, target.y + 2, { steps: 6 });
	await expect(page.locator('.slot-drop-line')).toBeVisible();
	await expect(hair).toHaveCSS('cursor', /^url\("data:image\/svg\+xml.*\b16 16, grabbing$/);
	const topLine = (await list.locator('.slot-drop-line').boundingBox())!;
	const topList = (await list.boundingBox())!;
	expect(topLine.y).toBeGreaterThanOrEqual(topList.y);
	expect(topLine.y + topLine.height).toBeLessThanOrEqual(topList.y + topList.height);
	await expect(page.locator('.slot-drag-preview')).toBeVisible();
	await expect(page.locator('.slot-drag-preview')).toContainText('Hair');
	const preview = (await page.locator('.slot-drag-preview').boundingBox())!;
	expect(Math.abs(preview.y + preview.height - target.y)).toBeLessThan(70);
	await page.keyboard.press('Escape');
	await page.mouse.up();
	expect(await keys()).toEqual(original);
	await expect(page.locator('.slot-drop-line')).toHaveCount(0);
	await expect(page.locator('.slot-drag-preview')).not.toBeVisible();
	await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
	await page.mouse.down();
	await page.mouse.move(target.x + target.width / 2, target.y + 2, { steps: 6 });
	const dropScroll = await list.evaluate((element) => element.scrollTop);
	await page.mouse.up();
	await expect.poll(keys).toEqual(['hair', ...original.filter((key) => key !== 'hair')]);
	await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(dropScroll);
	await expect(hair).toBeFocused();
	await expect(page.locator('#slot-menu')).not.toBeVisible();
	await page.locator('.header-undo').click();
	await expect.poll(keys).toEqual(original);
	const rail = page.locator('.slot-rail');
	const railHair = rail.locator('[data-rail="hair"][data-sortable]');
	const railHead = rail.locator('[data-rail="head"][data-sortable]');
	await railHair.click({ button: 'right' });
	const slotMenu = page.locator('#slot-menu');
	await expect(slotMenu).toBeVisible();
	await expect(slotMenu).toHaveAccessibleName('Hair slot');
	expect(await keys()).toEqual(original);
	const menuBounds = (await slotMenu.boundingBox())!;
	const openerBounds = (await railHair.boundingBox())!;
	expect(
		Math.max(
			menuBounds.x - openerBounds.x - openerBounds.width,
			openerBounds.x - menuBounds.x - menuBounds.width,
			0
		)
	).toBeLessThanOrEqual(16);
	expect(
		Math.max(
			menuBounds.y - openerBounds.y - openerBounds.height,
			openerBounds.y - menuBounds.y - menuBounds.height,
			0
		)
	).toBeLessThanOrEqual(16);
	await page.keyboard.press('Escape');
	await expect(railHair).toBeFocused();
	await page.keyboard.press('Shift+F10');
	await expect(slotMenu).toBeVisible();
	await expect(slotMenu).toHaveAccessibleName('Hair slot');
	await page.keyboard.press('Escape');
	const railSource = (await railHair.boundingBox())!;
	await page.mouse.move(railSource.x + 20, railSource.y + railSource.height / 2);
	await page.mouse.down();
	await page.mouse.move(railSource.x + 22, railSource.y + railSource.height / 2 + 2);
	await page.mouse.up();
	await expect(railHair).toHaveAttribute('aria-current', 'true');
	expect(await keys()).toEqual(original);
	const railTarget = (await railHead.boundingBox())!;
	await page.mouse.move(railSource.x + 20, railSource.y + railSource.height / 2);
	await page.mouse.down();
	await page.mouse.move(railTarget.x + 20, railTarget.y + 2, { steps: 6 });
	await expect(rail.locator('.slot-drop-line')).toBeVisible();
	await expect(list.locator('.slot-drop-line')).toHaveCount(0);
	await page.mouse.up();
	await expect.poll(keys).toEqual(['hair', ...original.filter((key) => key !== 'hair')]);
	await page.locator('.header-undo').click();
	await expect.poll(keys).toEqual(original);
	const fixedHidden = page.getByRole('button', { name: 'Not shown, 7 slots', exact: true });
	const fixedBounds = (await page.locator('.slot-add').boundingBox())!;
	const rejectSource = (await railHair.boundingBox())!;
	await page.mouse.move(rejectSource.x + 20, rejectSource.y + rejectSource.height / 2);
	await page.mouse.down();
	await page.mouse.move(railTarget.x + 20, railTarget.y + 2, { steps: 6 });
	await expect(rail.locator('.slot-drop-line')).toBeVisible();
	await page.mouse.move(fixedBounds.x + 20, fixedBounds.y + fixedBounds.height / 2, {
		steps: 6
	});
	await expect(page.locator('.slot-drop-line')).toHaveCount(0);
	await page.mouse.up();
	expect(await keys()).toEqual(original);
	await fixedHidden.click();
	const hidden = page.locator('.not-shown-row').filter({ hasText: 'Underwear' });
	await hidden.scrollIntoViewIfNeeded();
	const hiddenShow = hidden.getByRole('button', { name: 'Show Underwear', exact: true });
	await hiddenShow.click({ button: 'right' });
	await expect(slotMenu).toBeVisible();
	await expect(slotMenu).toHaveAccessibleName('Underwear slot');
	await expect(slotMenu.getByRole('menuitem', { name: 'Show slot', exact: true })).toBeVisible();
	await expect(slotMenu.getByRole('menuitem', { name: 'Make a custom copy…' })).toBeVisible();
	await expect(slotMenu.getByRole('menuitem', { name: 'Hide slot' })).toHaveCount(0);
	expect(await keys()).toEqual(original);
	await page.keyboard.press('Escape');
	await expect(hiddenShow).toBeFocused();
	await page.keyboard.press('Shift+F10');
	await slotMenu.getByRole('menuitem', { name: 'Show slot', exact: true }).click();
	await expect.poll(keys).toContain('underwear');
	await page.locator('.header-undo').click();
	await expect.poll(keys).toEqual(original);
	await hidden.scrollIntoViewIfNeeded();
	await list.evaluate((element) => {
		const last = element.querySelector<HTMLElement>('section[data-own]:last-of-type')!;
		element.scrollTop = last.offsetTop - 100;
	});
	const hiddenBox = (await hidden.boundingBox())!;
	const drop = await list.evaluate((element) => {
		const last = [...element.querySelectorAll<HTMLElement>('section[data-own]')].at(-1)!;
		const box = element.getBoundingClientRect();
		return { x: box.left + 30, y: box.top + last.offsetTop - element.scrollTop + 2 };
	});
	await page.mouse.move(hiddenBox.x + 24, hiddenBox.y + hiddenBox.height / 2);
	await page.mouse.down();
	await page.mouse.move(drop.x, drop.y, { steps: 6 });
	await expect(page.locator('.slot-drop-line')).toBeVisible();
	const restoreScroll = await list.evaluate((element) => element.scrollTop);
	await page.mouse.up();
	const restored = [...original];
	restored.splice(restored.length - 1, 0, 'underwear');
	await expect.poll(keys).toEqual(restored);
	await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(restoreScroll);
	await page.locator('.header-undo').click();
	await expect.poll(keys).toEqual(original);
	await expect(page.getByRole('button', { name: 'Show Underwear', exact: true })).toBeAttached();
	await list.evaluate((element) => {
		const last = [...element.querySelectorAll<HTMLElement>('section[data-own]')].at(-1)!;
		element.scrollTop = last.offsetTop - 40;
	});
	const dragToNotShown = async (key: string) => {
		const from = (await page.locator(`[data-slot-button="${key}"]`).boundingBox())!;
		const to = (await page.locator('.not-shown-toggle').boundingBox())!;
		await page.mouse.move(from.x + 20, from.y + 20);
		await page.mouse.down();
		await page.mouse.move(to.x + 20, to.y + 8, { steps: 6 });
		await expect(page.locator('.slot-drop-line')).toHaveCount(0);
	};
	// An empty slot dropped on Not shown hides, like Hide slot in its menu.
	await dragToNotShown('off_hand');
	await expect(page.locator('.not-shown-toggle')).toHaveAttribute('data-active', 'true');
	await page.mouse.up();
	await expect.poll(keys).toEqual(original.filter((key) => key !== 'off_hand'));
	await page.locator('.header-undo').click();
	await expect.poll(keys).toEqual(original);
	// A slot with items is refused with the menu's reason.
	await list.evaluate((element) => {
		element.scrollTop =
			element.querySelector<HTMLElement>('[data-group="main_hand"]')!.offsetTop - 40;
	});
	await dragToNotShown('main_hand');
	await expect(page.locator('.not-shown-toggle')).not.toHaveAttribute('data-active');
	await page.mouse.up();
	await expect(page.locator('.toast')).toContainText('Only empty slots can be hidden.');
	expect(await keys()).toEqual(original);
	await list.evaluate((element) => element.scrollTo({ top: 0, behavior: 'instant' }));
	const startHead = (await head.boundingBox())!;
	const listBox = (await list.boundingBox())!;
	await page.mouse.move(startHead.x + 25, startHead.y + 20);
	await page.mouse.down();
	await page.mouse.move(startHead.x + 25, listBox.y + listBox.height - 12, { steps: 8 });
	await page.clock.runFor(1000);
	const scrolled = await list.evaluate((element) => element.scrollTop);
	expect(scrolled).toBeGreaterThan(0);
	const feet = await list.evaluate((element) => {
		const section = element.querySelector<HTMLElement>('[data-group="feet"]')!;
		return {
			x: element.getBoundingClientRect().left + 30,
			y: element.getBoundingClientRect().top + section.offsetTop - element.scrollTop + 2
		};
	});
	await page.mouse.move(feet.x, feet.y);
	await page.clock.runFor(16);
	await expect(page.locator('.slot-drop-line')).toBeVisible();
	const beforeDistantDrop = await list.evaluate((element) => element.scrollTop);
	await page.mouse.up();
	const distantOrder = original.filter((key) => key !== 'head');
	distantOrder.splice(distantOrder.indexOf('feet'), 0, 'head');
	await expect.poll(keys).toEqual(distantOrder);
	await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(beforeDistantDrop);
	finish();
});

test('studio demo: touch slot headers scroll before a hold and drag after arming', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await page.setViewportSize({ width: 390, height: 780 });
	await openDemo(page);
	// The demo opens on its one-frame Standing, so the stage already holds still.
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	await page.clock.install();
	const session = await context.newCDPSession(page);
	await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
	const touch = (
		type: 'touchStart' | 'touchMove' | 'touchEnd',
		points: { x: number; y: number; id: number }[]
	) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points });
	const list = page.locator('#wardrobe-list');
	const keys = () =>
		list
			.locator('section[data-own]')
			.evaluateAll((all) => all.map((element) => (element as HTMLElement).dataset.group));
	const original = await keys();
	const head = page.locator('[data-slot-button="head"]');
	let box = (await head.boundingBox())!;
	const initialScroll = await list.evaluate((element) => element.scrollTop);
	await touch('touchStart', [{ x: box.x + 15, y: box.y + box.height / 2, id: 1 }]);
	await touch('touchMove', [{ x: box.x + 15, y: box.y - 70, id: 1 }]);
	await touch('touchMove', [{ x: box.x + 15, y: box.y - 100, id: 1 }]);
	await touch('touchEnd', []);
	await page.clock.runFor(350);
	await expect
		.poll(() => list.evaluate((element) => element.scrollTop))
		.toBeGreaterThan(initialScroll);
	expect(await keys()).toEqual(original);
	await expect(page.locator('#slot-menu')).not.toBeVisible();
	await list.evaluate((element) => element.scrollTo({ top: 0, behavior: 'instant' }));
	const hair = page.locator('[data-slot-button="hair"]');
	await hair.scrollIntoViewIfNeeded();
	box = (await hair.boundingBox())!;
	const start = { x: box.x + 15, y: box.y + box.height / 2, id: 2 };
	await touch('touchStart', [start]);
	await page.clock.runFor(300);
	await expect(
		hair.locator('xpath=ancestor::div[contains(@class,"bu-section-head")]')
	).toHaveAttribute('data-armed', 'true');
	await touch('touchMove', [{ ...start, y: start.y - 2 }]);
	await expect(list.locator('[data-dragged]')).toHaveCount(0);
	const listTop = (await list.boundingBox())!.y;
	await touch('touchMove', [{ ...start, y: listTop + 4 }]);
	await expect(list.locator('[data-dragged]')).toHaveCount(1);
	await page.clock.runFor(32);
	await expect(page.locator('.slot-drop-line')).toBeVisible();
	await expect(page.locator('.slot-drag-preview')).toBeVisible();
	await page.screenshot({ path: test.info().outputPath('slot-drop-top-390-dark.png') });
	await touch('touchMove', [{ ...start, x: 386, y: listTop + 4 }]);
	await page.clock.runFor(16);
	const previewBounds = (await page.locator('.slot-drag-preview').boundingBox())!;
	expect(previewBounds.x).toBeGreaterThanOrEqual(8);
	expect(previewBounds.x + previewBounds.width).toBeLessThanOrEqual(382);
	await page.screenshot({ path: test.info().outputPath('slot-drag-390-dark.png') });
	await touch('touchMove', [{ ...start, y: listTop + 4 }]);
	await page.clock.runFor(16);
	// Held at the top edge, the list scrolls up to Equipped, which reads as the top of the list: the drop lands there.
	for (
		let frame = 0;
		frame < 300 && (await list.evaluate((element) => element.scrollTop)) > 0;
		frame++
	)
		await page.clock.runFor(16);
	expect(
		await page.evaluate(
			({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.equipped-section'),
			{ x: start.x, y: listTop + 4 }
		)
	).toBe(true);
	await touch('touchEnd', []);
	await page.clock.runFor(32);
	await expect.poll(keys).toEqual(['hair', ...original.filter((key) => key !== 'hair')]);
	// Dropped over Equipped, the slot moved first: it shows right under Equipped, which follows the new order.
	await expect(section(page, 'Hair')).toBeInViewport();
	await expect(
		page
			.locator('[data-equipped-slot]')
			.evaluateAll((cells) =>
				cells.slice(0, 2).map((cell) => (cell as HTMLElement).dataset.equippedSlot)
			)
	).resolves.toEqual(['hair', 'head']);
	await expect(page.locator('.slot-drag-preview')).not.toBeVisible();
	await expect(page.locator('#slot-menu')).not.toBeVisible();
	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.locator('#experience-options .mobile-undo').click();
	await expect.poll(keys).toEqual(original);
	const rail = page.locator('.slot-rail');
	const railHair = rail.locator('[data-rail="hair"][data-sortable]');
	const railHead = rail.locator('[data-rail="head"][data-sortable]');
	const railSource = (await railHair.boundingBox())!;
	const railStart = { x: railSource.x + 15, y: railSource.y + railSource.height / 2, id: 3 };
	// The drag grip replaces the slot icon only while the slot is held, never at rest.
	await expect(railHair.locator('.slot-grip')).toBeHidden();
	await expect(railHair.locator('.group-icon')).toBeVisible();
	await touch('touchStart', [railStart]);
	await page.clock.runFor(300);
	await expect(railHair).toHaveAttribute('data-armed', 'true');
	await expect(railHair.locator('.slot-grip')).toBeVisible();
	await expect(railHair.locator('.group-icon')).toBeHidden();
	await touch('touchMove', [{ ...railStart, y: railStart.y - 2 }]);
	await expect(rail.locator('[data-dragged]')).toHaveCount(0);
	const railTarget = (await railHead.boundingBox())!;
	await touch('touchMove', [{ ...railStart, y: railTarget.y + 2 }]);
	await expect(rail.locator('[data-dragged]')).toHaveCount(1);
	await page.clock.runFor(32);
	await expect(rail.locator('.slot-drop-line')).toBeVisible();
	await expect(list.locator('.slot-drop-line')).toHaveCount(0);
	await touch('touchEnd', []);
	await page.clock.runFor(32);
	await expect.poll(keys).toEqual(['hair', ...original.filter((key) => key !== 'hair')]);
	await expect(page.locator('.slot-drag-preview')).not.toBeVisible();
	const navigationScroll = await list.evaluateHandle((element) => {
		const scroll = { ended: false };
		element.addEventListener('scrollend', () => (scroll.ended = true), { once: true });
		return scroll;
	});
	const navigation = (await railHead.boundingBox())!;
	await touch('touchStart', [
		{ x: navigation.x + 15, y: navigation.y + navigation.height / 2, id: 4 }
	]);
	await touch('touchEnd', []);
	await expect(railHead).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('#slot-menu')).not.toBeVisible();
	await expect
		.poll(() => navigationScroll.evaluate((scroll) => scroll.ended), {
			message: 'Head navigation finishes scrolling before the hold'
		})
		.toBe(true);
	await navigationScroll.dispose();
	const holdRail = (await railHead.boundingBox())!;
	const beforeHold = await keys();
	await touch('touchStart', [{ x: holdRail.x + 15, y: holdRail.y + 20, id: 5 }]);
	await page.clock.runFor(550);
	const slotMenu = page.locator('#slot-menu');
	await expect(slotMenu).toBeVisible();
	await expect(slotMenu).toHaveAccessibleName('Head slot');
	await touch('touchEnd', []);
	await page.clock.runFor(32);
	await expect(slotMenu).toBeVisible();
	await expect(railHead).toHaveAttribute('aria-current', 'true');
	expect(await keys()).toEqual(beforeHold);
	await page.keyboard.press('Escape');
	await expect(railHead).toBeFocused();
	await page.getByRole('button', { name: 'More options', exact: true }).focus();
	const more = section(page, 'Head').getByRole('button', { name: 'More actions for Head' });
	await expect(more).toHaveCSS('pointer-events', 'auto');
	const plus = section(page, 'Head').getByRole('button', { name: 'New head item' });
	await expect(plus).toHaveCSS('pointer-events', 'auto');
	const moreBox = (await more.boundingBox())!;
	await touch('touchStart', [
		{ x: moreBox.x + moreBox.width / 2, y: moreBox.y + moreBox.height / 2, id: 7 }
	]);
	await touch('touchEnd', []);
	await page.clock.runFor(32);
	await expect(slotMenu).toHaveAccessibleName('Head slot');
	const takeOff = slotMenu.getByRole('menuitem', { name: 'Take off head item' });
	const takeOffBox = (await takeOff.boundingBox())!;
	await touch('touchStart', [
		{ x: takeOffBox.x + takeOffBox.width / 2, y: takeOffBox.y + takeOffBox.height / 2, id: 8 }
	]);
	await touch('touchEnd', []);
	await page.clock.runFor(32);
	await expect(slotMenu).toBeHidden();
	await expect(page.locator('[data-equipped-slot="head"]')).toHaveAccessibleName('Head: empty');
	const plusBox = (await plus.boundingBox())!;
	await touch('touchStart', [
		{ x: plusBox.x + plusBox.width / 2, y: plusBox.y + plusBox.height / 2, id: 9 }
	]);
	await touch('touchEnd', []);
	await page.clock.runFor(32);
	const newItem = creationPanel(page, 'New item');
	await expect(newItem).toBeVisible();
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(newItem).toHaveCount(0);
	await page.getByRole('button', { name: 'Not shown, 7 slots', exact: true }).click();
	const hiddenShow = page.getByRole('button', { name: 'Show Underwear', exact: true });
	await hiddenShow.scrollIntoViewIfNeeded();
	const holdHidden = (await hiddenShow.boundingBox())!;
	await touch('touchStart', [{ x: holdHidden.x + 15, y: holdHidden.y + 20, id: 6 }]);
	await page.clock.runFor(550);
	await expect(slotMenu).toBeVisible();
	await expect(slotMenu).toHaveAccessibleName('Underwear slot');
	await touch('touchEnd', []);
	await page.clock.runFor(32);
	await expect(slotMenu).toBeVisible();
	expect(await keys()).toEqual(beforeHold);
	await page.keyboard.press('Escape');
	await expect(hiddenShow).toBeFocused();
	await session.detach();
	finish();
});

test('Wardrobe keyboard navigation browses without edits and uses one Tab stop for Equipped', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await openDemo(page);
	const grid = page.getByRole('grid', { name: 'Equipped', exact: true });
	const cell = (slot: string) => grid.locator(`[data-equipped-slot="${slot}"]`);
	const head = cell('head');
	const hair = cell('hair');
	const category = section(page, 'Head');
	const helmet = category.getByRole('button', { name: 'Steel helmet', exact: true });
	const hat = category.getByRole('button', { name: /^Wizard hat(,|$)/ });
	const undo = page.locator('.header-undo');

	await expect(grid.locator('button[tabindex="0"]')).toHaveCount(1);
	await expect(grid.getByRole('gridcell')).toHaveCount(10);
	const list = page.locator('#wardrobe-list');
	const beforeFocus = await list.boundingBox();
	await page.getByRole('button', { name: 'More actions for Equipped', exact: true }).focus();
	await page.keyboard.press('Tab');
	await expect(head).toBeFocused();
	await expect(grid).toHaveAccessibleDescription(/Browse tiles with arrows/);
	expect(await list.boundingBox()).toEqual(beforeFocus);
	await page.keyboard.press('ArrowRight');
	await expect(hair).toBeFocused();
	await expect(hair).toHaveAttribute('tabindex', '0');
	await page.keyboard.press('Tab');
	await expect(category.getByRole('button', { name: 'Head', exact: true })).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await expect(hair).toBeFocused();
	await page.keyboard.press('Control+End');
	await expect(cell('off_hand')).toBeFocused();
	const viewport = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 568 });
	await expect(grid.getByRole('row')).toHaveCount(3);
	await expect(cell('off_hand')).toBeFocused();
	// The first column continues across Equipped and category boundaries on narrow screens.
	await page.keyboard.press('Home');
	const lastRowStart = grid.getByRole('row').last().getByRole('button').first();
	await expect(lastRowStart).toBeFocused();
	await page.keyboard.press('ArrowDown');
	const emptyHead = category.getByRole('button', { name: 'Empty head', exact: true });
	await expect(emptyHead).toBeFocused();
	await expect(emptyHead).toBeInViewport();
	await page.keyboard.press('ArrowUp');
	await expect(lastRowStart).toBeFocused();
	await page.setViewportSize(viewport);
	await page.keyboard.press('Control+Home');
	await expect(head).toBeFocused();
	await page.keyboard.press('ArrowLeft');
	await expect(head).toBeFocused();
	await page.keyboard.press('Enter');
	const picker = page.getByRole('dialog', { name: 'Head items', exact: true });
	const pickerHelmet = picker.getByRole('button', { name: 'Steel helmet', exact: true });
	await expect(pickerHelmet).toBeFocused();
	await page.keyboard.press('ArrowLeft');
	const pickerEmpty = picker.getByRole('button', { name: 'Empty head', exact: true });
	await expect(pickerEmpty).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(pickerEmpty).toBeFocused();
	await expect(undo).toBeHidden();
	await page.keyboard.press('Escape');
	await expect(head).toBeFocused();

	await helmet.focus();
	await page.keyboard.press('ArrowDown');
	const hairItem = section(page, 'Hair').locator('button.item-tile').nth(1);
	await expect(hairItem).toBeFocused();
	await expect(hairItem).toBeInViewport();
	await page.keyboard.press('ArrowUp');
	await expect(helmet).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(hat).toBeFocused();
	await expect(helmet).toHaveAttribute('aria-pressed', 'true');
	await expect(undo).toBeHidden();
	// Held, Enter wears it once and does not take it off again.
	await page.keyboard.down('Enter');
	await page.keyboard.down('Enter');
	await page.keyboard.up('Enter');
	await expect(hat).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Space');
	await expect(category.getByRole('button', { name: 'Empty head' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(hat).toBeFocused();

	// The rail's Enter lands on Try on's first action, which must wait for its own press.
	await page.getByRole('tab', { name: 'Try on', exact: true }).click();
	const firstAction = page
		.getByRole('tabpanel', { name: 'Try on', exact: true })
		.getByRole('button')
		.first();
	await page.locator('[data-rail-equipped]').focus();
	await page.keyboard.down('Enter');
	await expect(firstAction).toBeFocused();
	await page.keyboard.down('Enter');
	await page.keyboard.down('Enter');
	await page.keyboard.up('Enter');
	await expect(firstAction).toBeFocused();
	await expect(page.locator('.project-btn .badge')).toHaveText('Demo');
	await page.getByRole('tab', { name: 'Equipped', exact: true }).click();

	// Resizing moves this slot to another row while its picker is open. The picker stays, and focus returns to the slot.
	const mainHand = cell('main_hand');
	const weapons = page.locator('#equipped-picker');
	const sword = weapons.getByRole('button', { name: 'Steel longsword', exact: true });
	await mainHand.focus();
	await page.keyboard.press('Enter');
	await expect(sword).toBeFocused();
	await page.setViewportSize({ width: 900, height: 800 });
	await expect(grid.getByRole('row')).toHaveCount(3);
	await expect(sword).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(weapons).toBeHidden();
	await expect(mainHand).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(sword).toBeFocused();
	await page.setViewportSize(viewport);
	await expect(grid.getByRole('row')).toHaveCount(2);
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('Enter');
	await expect(weapons).toBeVisible();
	await expect(weapons.getByRole('button', { name: 'Empty main hand' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(weapons).toBeHidden();
	await expect(mainHand).toHaveAccessibleName('Main hand: empty');
	await expect(mainHand).toBeFocused();
	await finish();
});

test('studio demo: dressing, undo, recolor, outfits, keyboard views and theme survive a reload and export', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await openDemo(page);
	// Tile names start with the item name; status words (such as missing frames) follow after a comma.
	const pressed = (name: string) =>
		page
			.locator('.equipment-scroll')
			.getByRole('button', {
				// Plain names only (letters, spaces and commas), so no escaping is needed.
				name: new RegExp(`^${name}(,|$)`)
			})
			.getAttribute('aria-pressed');
	const stage = () =>
		page
			.locator('.world-actors')
			.first()
			.evaluate((c) => (c as HTMLCanvasElement).toDataURL());

	// The demo opens on its one-frame Standing, so the stage holds still and is comparable.
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	assert.equal(await pressed('Steel helmet'), 'true');
	// Undo and Redo appear at the start of the end-anchored group, only while usable, so history never moves Mount
	// settings, Random look, Share, Export, Full screen or More.
	const barX = () =>
		page
			.locator('.header-actions button:not(.header-undo, .header-redo)')
			.evaluateAll((buttons) => buttons.map((b) => Math.round(b.getBoundingClientRect().x)));
	await expect(page.locator('.header-undo')).toBeHidden();
	await expect(page.locator('.header-redo')).toBeHidden();
	const emptyHistoryBar = await barX();
	await page.locator('.equipment-scroll .item-tile', { hasText: 'Wizard hat' }).click();
	assert.equal(await pressed('Wizard hat'), 'true');
	await expect(page.locator('.header-undo')).toBeVisible();
	await expect(page.locator('.header-redo')).toBeHidden();
	assert.deepEqual(await barX(), emptyHistoryBar);
	assert.equal(await pressed('Steel helmet'), 'false');
	step('wear swaps the item in the slot');

	await page.locator('.equipment-scroll .item-tile', { hasText: 'Wizard hat' }).click();
	assert.equal(await pressed('Wizard hat'), 'false');
	assert.equal(await pressed('Empty head'), 'true');
	await expect(page.locator('.item-tile[data-selected]')).toHaveAccessibleName(/^Wizard hat(,|$)/);
	await page
		.locator('.equipment-scroll')
		.getByRole('button', { name: 'Empty head', exact: true })
		.click();
	await expect(page.locator('.header-undo')).toHaveAttribute(
		'aria-label',
		'Undo Take off Wizard hat'
	);
	await page.locator('.equipment-scroll .item-tile', { hasText: 'Wizard hat' }).click();
	assert.equal(await pressed('Wizard hat'), 'true');
	step(
		'tapping a worn item takes it off, tapping again wears it; Empty with nothing worn adds no undo step'
	);

	for (let i = 0; i < 3; i++) await page.getByRole('button', { name: /^Undo/ }).click();
	// An emptied Undo leaves the bar; Redo shows right of where it was.
	await expect(page.locator('.header-undo')).toBeHidden();
	await expect(page.locator('.header-redo')).toBeVisible();
	assert.deepEqual(await barX(), emptyHistoryBar);
	assert.equal(await pressed('Steel helmet'), 'true');
	await page.keyboard.press('Control+Shift+Z');
	assert.equal(await pressed('Wizard hat'), 'true');
	step('undo / redo (button + shortcut)');

	// Equipped holds one cell per shown slot; a cell's picker wears in place, a header reset takes off its slot, and the
	// Equipped reset takes off everything in one Undo step.
	const equipped = page.getByRole('grid', { name: 'Equipped', exact: true });
	await expect(equipped.getByRole('button')).toHaveCount(10);
	const wardrobeList = page.locator('#wardrobe-list');
	await wardrobeList.evaluate((list) => list.scrollTo({ top: 0, behavior: 'instant' }));
	const headCell = equipped.getByRole('button', { name: 'Head: Wizard hat', exact: true });
	// An Equipped cell is an ordinary Wardrobe item tile at its compact size: the same art fitting, inset and caption.
	const tileLayout = (tile: import('@playwright/test').Locator) =>
		tile.evaluate((element) => {
			const canvas = element.querySelector<HTMLCanvasElement>('.bu-tile-art canvas')!;
			const caption = getComputedStyle(element.querySelector('.tile-caption')!);
			const style = getComputedStyle(element);
			return {
				// The artwork's own proportions and how it is fitted, not the canvas box (square either way).
				aspect: Math.round((canvas.width / canvas.height) * 100) / 100,
				fit: getComputedStyle(canvas).objectFit,
				padding: style.padding,
				font: caption.fontSize,
				line: caption.lineHeight,
				clamp: getComputedStyle(element.querySelector('.bu-tile-label')!).webkitLineClamp
			};
		});
	const hatTile = page
		.locator('.equipment-scroll section[data-group="head"]')
		.locator('[data-tile="hat_wizard"]');
	// Tile artwork mounts once it scrolls into view: wait for both canvases before reading them.
	await expect(headCell.locator('.bu-tile-art canvas')).toHaveCount(1);
	await expect(hatTile.locator('.bu-tile-art canvas')).toHaveCount(1);
	expect(await tileLayout(headCell)).toEqual(await tileLayout(hatTile));
	// Only the art box differs: 32 px in the compact cell, 78 px in an ordinary tile.
	const artBox = (tile: import('@playwright/test').Locator) =>
		tile.locator('.bu-tile-art').evaluate((art) => Math.round(art.getBoundingClientRect().height));
	expect([await artBox(headCell), await artBox(hatTile)]).toEqual([32, 78]);
	await headCell.click();
	const slotPicker = page.getByRole('dialog', { name: 'Head items', exact: true });
	// Picker tiles are named like their Wardrobe tiles, statuses (missing frames) included.
	await expect(slotPicker.getByRole('button', { name: /^Wizard hat(,|$)/ })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(slotPicker).toBeHidden();
	await expect(headCell).toBeFocused();
	await headCell.click();
	await slotPicker.getByRole('button', { name: 'Steel helmet', exact: true }).click();
	await expect(slotPicker).toBeVisible();
	await expect(
		slotPicker.getByRole('button', { name: 'Steel helmet', exact: true })
	).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Escape');
	await expect(slotPicker).toBeHidden();
	assert.equal(await pressed('Steel helmet'), 'true');
	// Worn in place: the list stays at Equipped instead of revealing the item's tile.
	expect(await wardrobeList.evaluate((list) => list.scrollTop)).toBe(0);
	const headMore = section(page, 'Head').getByRole('button', { name: 'More actions for Head' });
	const headMenu = page.locator('#slot-menu');
	const equippedMore = page.getByRole('button', { name: 'More actions for Equipped', exact: true });
	const equippedMenu = page.getByRole('menu', { name: 'Actions for Equipped', exact: true });
	await page.getByRole('button', { name: 'More options', exact: true }).focus();
	await page.mouse.move(0, 0);
	const equippedPlus = page.locator('[data-trail="wardrobe.equippedNewItem"]');
	await expect(equippedMore).toHaveCSS('pointer-events', 'none');
	await expect(equippedPlus).toHaveCSS('pointer-events', 'none');
	await equipped.locator('[data-equipped-slot="head"]').hover();
	await expect(equippedMore).toHaveCSS('pointer-events', 'auto');
	await expect(equippedPlus).toHaveCSS('pointer-events', 'auto');
	await expect(section(page, 'Head').getByRole('button', { name: 'Random head item' })).toHaveCount(
		0
	);
	await expect(
		section(page, 'Head').getByRole('button', { name: 'Take off head item' })
	).toHaveCount(0);
	const randomHead = headMenu.getByRole('menuitem', { name: 'Random head item', exact: true });
	await section(page, 'Head').getByRole('button', { name: 'Head', exact: true }).hover();
	await headMore.click({ button: 'right' });
	await expect(randomHead).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await expect(headMenu).toBeHidden();
	await headMore.click();
	await expect(headMenu).toBeVisible();
	await expect(headMenu.getByRole('menuitem', { name: 'New head item' })).toHaveCount(0);
	const takeOffHead = headMenu.getByRole('menuitem', { name: 'Take off head item', exact: true });
	await takeOffHead.click();
	assert.equal(await pressed('Empty head'), 'true');
	await expect(headMenu).toBeHidden();
	await expect(headMore).toBeFocused();
	await section(page, 'Head').getByRole('button', { name: 'Head', exact: true }).hover();
	await headMore.click();
	await expect(takeOffHead).toBeDisabled();
	await randomHead.click();
	await expect(headMenu).toBeVisible();
	await expect(randomHead).toBeFocused();
	assert.equal(await pressed('Empty head'), 'false');
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: /^Undo/ }).click();
	assert.equal(await pressed('Empty head'), 'true');
	await page.getByRole('tab', { name: 'Equipped', exact: true }).hover();
	await equippedMore.click({ button: 'right' });
	await expect(
		equippedMenu.getByRole('menuitem', { name: 'Random look', exact: true })
	).toBeFocused();
	await page.keyboard.press('Escape');
	await equippedMore.press('Shift+F10');
	await equippedMenu.getByRole('menuitem', { name: 'Take off all', exact: true }).click();
	await expect(equipped.getByRole('button', { name: /: empty$/ })).toHaveCount(10);
	await expect(page.locator('[data-rail-equipped]')).not.toHaveAttribute('data-filled');
	await expect(page.locator('.overview-head .bu-section-count')).toHaveCount(0);
	await expect(equippedMore).toBeFocused();
	await equippedMore.click();
	const takeOffAll = equippedMenu.getByRole('menuitem', { name: 'Take off all', exact: true });
	await expect(takeOffAll).toBeDisabled();
	await expect(
		equippedMenu.getByRole('menuitem', { name: 'Random look', exact: true })
	).toBeFocused();
	await page.keyboard.press('End');
	await expect(takeOffAll).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(equippedMenu).toBeVisible();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect(
		equipped.getByRole('button', { name: 'Hair: Messy brown hair', exact: true })
	).toBeVisible();
	assert.equal(await pressed('Empty head'), 'true');
	for (let i = 0; i < 2; i++) await page.getByRole('button', { name: /^Undo/ }).click();
	assert.equal(await pressed('Wizard hat'), 'true');
	step(
		'Equipped picks per slot, the category menu changes one slot, and Take off all clears the look'
	);

	await equipmentGroup(page, 'Main hand');
	await expect(page.getByRole('heading', { name: 'Main hand', exact: true })).toBeVisible();
	assert.equal(await pressed('Steel longsword'), 'true');
	await equipmentGroup(page, 'Off hand');
	await expect(page.getByRole('heading', { name: 'Off hand', exact: true })).toBeVisible();
	// Both the empty category's New tile and its revealed header plus target Off hand.
	await expect(page.getByRole('group', { name: 'Off hand items', exact: true })).toHaveText('New');
	const offHandPlus = page
		.locator('[data-group="off_hand"] .wardrobe-section-head')
		.getByRole('button', { name: 'New off hand item', exact: true });
	await expect(page.locator('[data-group="off_hand"] .bu-section-count')).toHaveCount(0);
	await page.locator('[data-slot-button="off_hand"]').hover();
	await expect(offHandPlus).toBeVisible();
	await offHandPlus.click();
	const demoNewItem = creationPanel(page, 'New item');
	await expect(demoNewItem).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(demoNewItem).toHaveCount(0);
	await page.locator('[data-slot-button="off_hand"]').hover();
	await page.getByRole('button', { name: 'More actions for Off hand', exact: true }).click();
	await expect(headMenu.getByRole('menuitem', { name: 'Hide slot' })).toBeEnabled();
	const emptySlotActions = headMenu.getByRole('menuitem', { name: /Random|Take off/ });
	await expect(emptySlotActions).toHaveCount(3);
	await expect(emptySlotActions.nth(0)).toBeDisabled();
	await expect(emptySlotActions.nth(1)).toBeDisabled();
	await expect(emptySlotActions.nth(2)).toBeDisabled();
	await page.keyboard.press('Escape');
	await equipmentGroup(page, 'Head');
	step('held items have separate Main hand and Off hand groups');

	const before = await stage();
	await equipmentMode(page, 'Colors');
	// The Colors rail lists exactly the worn sections in Wardrobe's order, and both follows and drives the list.
	const colorsList = page.locator('.color-sections');
	const colorsRail = page.getByRole('navigation', { name: 'Color categories', exact: true });
	const colorTabs = colorsRail.getByRole('button');
	const colorTab = (name: string) => colorsRail.getByRole('button', { name, exact: true });
	const colorSection = (name: string) =>
		colorsList
			.locator('section[data-owner]')
			.filter({ has: page.getByRole('heading', { name, exact: true }) });
	// A palette tile's name gains ", changed" while its color differs from the original.
	const colorTile = (owner: string, material: string) =>
		colorsList.getByRole('button', { name: new RegExp(`^${owner}: ${material}(, changed)?$`) });
	const sectionTop = async (name: string) => {
		const [section, box] = await Promise.all([
			colorSection(name).boundingBox(),
			colorsList.boundingBox()
		]);
		return Math.round(section!.y - box!.y);
	};
	expect(
		await colorTabs.evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label')))
	).toEqual([
		'Character',
		'Wizard hat',
		'Messy brown hair',
		'Leather vest',
		'Red cape',
		'Steel longsword'
	]);
	await expect(colorsRail.locator('[tabindex="0"]')).toHaveCount(1);
	await colorTab('Leather vest').click();
	await expect(colorTab('Leather vest')).toHaveAttribute('aria-current', 'true');
	await expect.poll(() => sectionTop('Leather vest')).toBeLessThanOrEqual(1);
	const vestBody = colorSection('Leather vest').locator('.section-body');
	await expect(vestBody).toHaveAttribute('data-bu-fade', '');
	const outlineFits = await vestBody
		.locator('.color-tile')
		.first()
		.evaluate((tile) => {
			const mask = tile.closest('.section-body')!.getBoundingClientRect();
			const { left } = tile.getBoundingClientRect();
			const { outlineWidth, outlineOffset } = getComputedStyle(tile);
			return left - mask.left >= parseFloat(outlineWidth) + parseFloat(outlineOffset);
		});
	expect(outlineFits, 'the pinned section mask leaves room for the leading tile outline').toBe(
		true
	);
	await colorsList.evaluate((list) => {
		(list as HTMLElement).scrollTop = (list as HTMLElement).scrollHeight;
	});
	await expect(colorTab('Steel longsword')).toHaveAttribute('aria-current', 'true');
	await colorTab('Steel longsword').focus();
	await page.keyboard.press('Home');
	await expect(colorTabs.first()).toBeFocused();
	await expect(colorTabs.first()).toHaveAttribute('aria-current', 'true');
	await expect
		.poll(() => colorsList.evaluate((list) => (list as HTMLElement).scrollTop))
		.toBeLessThanOrEqual(1);
	await page.keyboard.press('End');
	await expect(colorTabs.last()).toBeFocused();
	await expect(colorTabs.last()).toHaveAttribute('aria-current', 'true');
	await page.keyboard.press('ArrowUp');
	await expect(colorTabs.nth(4)).toBeFocused();
	await expect(colorTabs.nth(4)).toHaveAttribute('aria-current', 'true');
	await expect(colorsRail.locator('[tabindex="0"]')).toHaveCount(1);
	step(
		'colors rail lists worn categories in Wardrobe order and jumps, follows and keys through them'
	);
	// A palette tile opens its material's choices in one shared picker.
	const shirtTile = colorTile('Character', 'Shirt');
	await shirtTile.click();
	const shirtPicker = page.getByRole('dialog', { name: 'Character: Shirt', exact: true });
	await expect(shirtPicker.getByRole('radio', { checked: true })).toBeFocused();
	await shirtPicker.locator('.swatch[aria-label="azure"]').click();
	await expect.poll(stage).not.toBe(before);
	await expect(shirtPicker.locator('.swatch[aria-label="azure"]')).toHaveAttribute(
		'aria-checked',
		'true'
	);
	await page.keyboard.press('Escape');
	await expect(shirtPicker).toBeHidden();
	await expect(shirtTile).toBeFocused();
	step('recolor changes the stage pixels');

	// A tile shows its material's color and recolors in place, its picker open while comparing.
	const capeTile = colorTile('Red cape', 'Cloth');
	const capeRamp = () =>
		capeTile
			.locator('.color-tile-ramp i')
			.first()
			.evaluate((i) => getComputedStyle(i).backgroundColor);
	const capeBefore = await capeRamp();
	await expect(capeTile.locator('.color-tile-dot')).toHaveCount(0);
	await capeTile.click();
	const colorPicker = page.getByRole('dialog', { name: 'Red cape: Cloth', exact: true });
	await expect(colorPicker.getByRole('radio', { checked: true })).toBeFocused();
	// Original, the presets and the well wrap in rows of five, with no gap left at the end of a row.
	expect(
		await colorPicker.locator('.swatch').evaluateAll((swatches) => {
			const rows = new Map<number, number>();
			for (const swatch of swatches) {
				const top = Math.round(swatch.getBoundingClientRect().top);
				rows.set(top, (rows.get(top) ?? 0) + 1);
			}
			return [...rows.values()];
		})
	).toEqual([5, 5, 4]);
	await colorPicker.getByRole('radio', { name: 'moss', exact: true }).click();
	await expect.poll(capeRamp).not.toBe(capeBefore);
	// The tile's dot and its rail entry's dot follow; headers show no count.
	await expect(colorTab('Red cape')).toHaveAttribute('data-filled');
	await expect(colorSection('Red cape').locator('.bu-section-count')).toHaveCount(0);
	await expect(capeTile).toHaveAccessibleName('Red cape: Cloth, changed');
	await expect(capeTile.locator('.color-tile-dot')).toHaveCount(1);
	await expect(colorPicker).toBeVisible();
	await expect(colorPicker.getByRole('radio', { name: 'moss', exact: true })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	// Its own color well previews on the tile while dragged and commits once.
	const mossRamp = await capeRamp();
	const dialogWell = colorPicker.locator('input[type="color"]');
	await dialogWell.evaluate((input) => {
		(input as HTMLInputElement).value = '#3366cc';
		input.dispatchEvent(new Event('input', { bubbles: true }));
	});
	await expect.poll(capeRamp).not.toBe(mossRamp);
	await dialogWell.evaluate((input) => input.dispatchEvent(new Event('change', { bubbles: true })));
	await page.keyboard.press('Escape');
	await expect(colorPicker).toBeHidden();
	await expect(capeTile).toBeFocused();
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect.poll(capeRamp).toBe(mossRamp);
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect.poll(capeRamp).toBe(capeBefore);
	step('Colors tiles recolor in place from their own picker');

	// The custom picker previews while it is dragged, but only its close adds one undo step.
	await shirtTile.click();
	const pickWell = shirtPicker.locator('.swatch.pick');
	const picker = pickWell.locator('input[type="color"]');
	const picked = '#3366cc';
	const azureStage = await stage();
	const azureSwatch = shirtPicker.locator('.swatch[aria-label="azure"]');
	const { width, height } = (await azureSwatch.boundingBox())!;
	await expect(pickWell).toHaveCSS('width', `${width}px`);
	await expect(pickWell).toHaveCSS('height', `${height}px`);
	await picker.focus();
	await expect(pickWell).not.toHaveAttribute('data-selected', 'true');
	await picker.evaluate((input, value) => {
		const element = input as HTMLInputElement;
		element.value = value;
		element.dispatchEvent(new Event('input', { bubbles: true }));
	}, picked);
	await expect.poll(stage).not.toBe(azureStage);
	await expect(pickWell).toHaveAttribute('data-selected', 'true');
	await expect(azureSwatch).toHaveAttribute('aria-checked', 'false');
	await expect
		.poll(() => pickWell.evaluate((well) => getComputedStyle(well).backgroundColor))
		.toBe('rgb(51, 102, 204)');
	await picker.evaluate((input) => input.dispatchEvent(new Event('change', { bubbles: true })));
	await expect(pickWell).toHaveAttribute('data-selected', 'true');
	// Undo sits outside the picker, so pressing it closes the picker; the tile reopens it.
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect(shirtPicker).toBeHidden();
	await shirtTile.click();
	await expect(pickWell).not.toHaveAttribute('data-selected', 'true');
	await expect(azureSwatch, 'one undo step takes back the whole drag').toHaveAttribute(
		'aria-checked',
		'true'
	);
	await page.getByRole('button', { name: /^Undo/ }).click();
	await shirtTile.click();
	await expect(
		shirtPicker.locator('.swatch').first(),
		'the drag was the only step after the swatch'
	).toHaveAttribute('aria-checked', 'true');
	await page.keyboard.press('Escape');
	await expect(shirtPicker).toBeHidden();
	step('a dragged custom color previews live and commits as one undo step');

	// Each section header opens its menu: Reset becomes available after a color changes, and the Character menu
	// also holds every listed color at once.
	const colorMenu = page.getByRole('menu', { name: 'Actions for Character', exact: true });
	await colorSection('Character').getByRole('button', { name: 'Character', exact: true }).click();
	await expect(colorMenu).toBeVisible();
	expect(await colorMenu.getByRole('menuitem').allTextContents()).toEqual([
		'Random character colors',
		'Reset character colors',
		'Random all colors',
		'Reset all colors'
	]);
	const resetCharacter = colorMenu.getByRole('menuitem', {
		name: 'Reset character colors',
		exact: true
	});
	await expect(resetCharacter).toBeDisabled();
	await expect(colorMenu.getByRole('menuitem').first()).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(resetCharacter).toBeFocused();
	await page.keyboard.press('Space');
	await expect(colorMenu).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(colorMenu).toBeHidden();
	await shirtTile.click();
	await shirtPicker.locator('.swatch[aria-label="azure"]').click();
	await page.keyboard.press('Escape');
	await colorSection('Character').locator('.color-section-head').click({ button: 'right' });
	await expect(colorMenu).toBeVisible();
	await resetCharacter.click();
	await expect(colorMenu).toBeHidden();
	await expect(shirtTile).toHaveAccessibleName('Character: Shirt');
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect(shirtTile).toHaveAccessibleName('Character: Shirt, changed');
	// An open picker moves straight to another tile's material.
	await shirtTile.click();
	await expect(shirtPicker).toBeVisible();
	await capeTile.click();
	await expect(colorPicker).toBeVisible();
	await expect(shirtPicker).toHaveCount(0);
	await page.keyboard.press('Escape');
	// Reset all, from Character, clears every listed color as one named step.
	await colorSection('Character').getByRole('button', { name: 'Character', exact: true }).click();
	await colorMenu.getByRole('menuitem', { name: 'Reset all colors', exact: true }).click();
	await expect(colorsList.locator('.color-tile-dot')).toHaveCount(0);
	await expect(
		page.getByRole('button', { name: 'Undo Reset all colors', exact: true })
	).toBeVisible();
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect(shirtTile).toHaveAccessibleName('Character: Shirt, changed');
	await colorSection('Character').getByRole('button', { name: 'Character', exact: true }).click();
	for (const name of ['Random character colors', 'Random all colors']) {
		const action = colorMenu.getByRole('menuitem', { name, exact: true });
		await action.click();
		await action.press('Enter');
		await expect(action).toBeFocused();
	}
	await page.keyboard.press('Escape');
	const capeMenu = page.getByRole('menu', { name: 'Actions for Red cape', exact: true });
	await colorSection('Red cape').getByRole('button', { name: 'Red cape', exact: true }).click();
	const randomCape = capeMenu.getByRole('menuitem', {
		name: 'Random Red cape colors',
		exact: true
	});
	await randomCape.click();
	await expect(randomCape).toBeFocused();
	await page.keyboard.press('Escape');
	// The header randomizes in one click, as one named step.
	await colorSection('Red cape').hover();
	const capeLook = await capeRamp();
	await colorSection('Red cape')
		.getByRole('button', { name: 'Random Red cape colors', exact: true })
		.click();
	await expect.poll(capeRamp).not.toBe(capeLook);
	await expect(
		page.getByRole('button', { name: 'Undo Random Red cape colors', exact: true })
	).toBeVisible();
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect.poll(capeRamp).toBe(capeLook);
	step('section menus reset and randomize their colors, the Character menu all of them');

	await equipmentMode(page, 'Outfits');
	await page.getByRole('button', { name: 'Save current look', exact: true }).click();
	await page.locator('input[aria-label="Outfit name"]').fill('Smoke look');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await page.locator('.outfits .row', { hasText: 'Smoke look' }).waitFor();
	await expect(page.locator('.outfits .row', { hasText: 'Smoke look' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(page.locator('.outfits .badge')).toHaveCount(0);
	step('outfit saved and selected without a redundant badge');
	// The demo has no Trash: its own outfits stay, one saved on it is deleted (asking first) and Undo brings it back.
	for (const [outfit, locked] of [
		['Adventurer', true],
		['Smoke look', false]
	] as const) {
		await page.getByRole('button', { name: `More actions for ${outfit}`, exact: true }).click();
		const remove = page
			.getByRole('menu', { name: `Actions for ${outfit}`, exact: true })
			.getByRole('menuitem', { name: 'Delete…', exact: true });
		if (locked) {
			await expect(remove).toHaveAttribute('aria-disabled', 'true');
			await expect(remove).toHaveAccessibleDescription('The demo’s own outfits can’t be deleted');
			await page.keyboard.press('Escape');
		} else {
			await remove.click();
			await page
				.getByRole('alertdialog', { name: `Delete ${outfit}?`, exact: true })
				.getByRole('button', { name: 'Delete', exact: true })
				.click();
		}
	}
	await expect(page.locator('.outfits .row', { hasText: 'Smoke look' })).toHaveCount(0);
	await page.locator('.bu-toast-region').getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(page.locator('.outfits .row', { hasText: 'Smoke look' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	step('a demo outfit saved here can be deleted and undone, its own outfits cannot');

	await inspectStage(page);
	await page.keyboard.press('2');
	assert.equal(
		await page
			.locator('.canvas-bar')
			.getByRole('button', { name: 'Face east' })
			.getAttribute('aria-pressed'),
		'true'
	);
	await page.keyboard.press('0');
	assert.equal(await page.locator('.all-dirs canvas').count(), 4);
	await expectDirectionGrid(page, ['south', 'north', 'west', 'east'], 2);
	await page.keyboard.press('0');
	step('keyboard: direction + all directions');
	await page
		.getByRole('dialog', { name: 'View frames', exact: true })
		.getByRole('button', { name: 'Close', exact: true })
		.click();

	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	await page.getByRole('button', { name: 'Appearance', exact: true }).click();
	await page.getByRole('radio', { name: 'Light', exact: true }).check();
	await expect(page.locator('[data-setting="theme"] .lucide-sun-moon')).toBeVisible();
	await expect(page.getByRole('radiogroup', { name: 'Theme', exact: true })).toHaveClass(
		/\bbu-segmented\b/
	);
	await expect(page.getByRole('radio', { name: 'Light', exact: true })).toBeChecked();
	await page.getByRole('radio', { name: 'Light', exact: true }).press('ArrowLeft');
	await expect(page.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked();
	await page.getByRole('radio', { name: 'Light', exact: true }).check();
	await page
		.getByRole('dialog', { name: 'Settings' })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
	step('theme switch');

	await reloadStudio(page, { waitUntil: 'networkidle' });
	await page.waitForSelector('.world-actors');
	assert.equal(await pressed('Wizard hat'), 'true');
	await equipmentMode(page, 'Outfits');
	assert.ok(await page.locator('.outfits .row', { hasText: 'Smoke look' }).isVisible());
	assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
	step('outfit, colors, presets and theme survive a reload');

	await page.getByRole('button', { name: 'Export' }).first().click();
	const dl = page.getByRole('button', { name: /Download ZIP · \d+ KB/ });
	await dl.waitFor();
	const [download] = await Promise.all([page.waitForEvent('download'), dl.click()]);
	const bytes = readFileSync((await download.path())!);
	assert.equal(bytes.subarray(0, 2).toString(), 'PK');
	for (const f of ['manifest.json', 'layers/hat_wizard/'])
		assert.ok(bytes.includes(Buffer.from(f)), `zip has ${f}`);
	step(`export ${download.suggestedFilename()} ${Math.round(bytes.length / 1024)} KB`);

	// zip names (stored uncompressed in the zip headers)
	assert.ok(bytes.includes(Buffer.from('README.txt')), 'zip has README.txt');
	assert.ok(!bytes.includes(Buffer.from('godot/')), 'the default ZIP has no Godot adapter');
	expect(download.suggestedFilename()).toBe('Adventurer-generic.pixeldoll.zip');
	await expect(page.locator('dialog[open]')).toHaveCount(0);
	await expect(page.locator('.toast').getByText('Export download started.')).toBeVisible();
	finish();
});

test('studio demo: base colors, Create size and direction pricing, stripped dev hooks and the offline banner', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await openDemo(page);
	// ---- B15: base colors, Create options, offline banner ----
	await equipmentMode(page, 'Colors');
	assert.deepEqual(
		(await page.locator('.color-sections .color-tile-label').allTextContents()).slice(0, 3),
		['Shirt', 'Shorts', 'Skin']
	);
	step('base colors: Shirt, Shorts and Skin recolor separately');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const cost = async () => {
		const value = await page.locator('.creation-action .creation-estimate').textContent();
		assert.ok(value, 'Create cost is shown');
		return value;
	};
	const eight = await cost();
	assert.equal(
		await page.getByRole('radio', { name: 'Top-down 8', exact: true }).getAttribute('aria-checked'),
		'true'
	);
	await expect(page.getByRole('radio', { name: '64', exact: true })).toBeChecked();
	await page.getByRole('radio', { name: 'Top-down 4', exact: true }).click();
	assert.equal(await cost(), eight); // creation draws every view once and animates none: directions do not change its price
	await page.getByRole('radio', { name: '96', exact: true }).click();
	// Frame size is under Advanced.
	await page.getByRole('button', { name: /^Advanced/, expanded: false }).click();
	assert.equal(
		await page.getByRole('spinbutton', { name: 'Frame size', exact: true }).inputValue(),
		'128'
	);
	assert.notEqual(await cost(), eight); // the draw is priced by body size
	await page.getByRole('button', { name: /^Advanced/ }).focus();
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('.creation-rail'));
	step('Create: visible size and direction controls update frame and full generation cost');
	assert.equal(
		await page.evaluate(() => !!window.__queue || !!window.__studio),
		false,
		'the production build strips the queue and Studio hooks'
	);
	await context.setOffline(true);
	await page.locator('.offline-banner', { hasText: 'You’re offline' }).waitFor();
	await pickItem(page, 'Wizard hat'); // everything else still works
	await context.setOffline(false);
	await page.locator('.offline-banner').waitFor({ state: 'detached' });
	step('offline: banner shown, back online: banner gone (queue pause checked on the dev server)');
	finish();
});

test('studio demo: New character keeps Create in view on every window size while its form scrolls', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await page.setViewportSize({ width: 1920, height: 1080 });
	await openDemo(page);
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const creator = page.getByRole('region', { name: 'New character', exact: true });
	const body = creator.locator('.creation-page');
	const create = creator.getByRole('button', { name: 'Create character', exact: true });
	const scrolls = () => body.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
	// A creation screen: the screen's name sits in the top bar, the character's Name in the form.
	await expect(
		page.locator('.experience-header').getByRole('heading', { name: 'New character', level: 1 })
	).toBeVisible();
	await expect(
		creator.getByRole('textbox', { name: 'Character name (optional)', exact: true })
	).toBeVisible();
	for (const [width, height] of [
		[1920, 1080],
		[1440, 900]
	] as const) {
		await page.setViewportSize({ width, height });
		await expect(create).toBeInViewport();
	}
	step('1920x1080 and 1440x900: the panel and Create stay in view');
	// Expanding Advanced scrolls the page, but every field stays reachable and Create stays put.
	await creator.getByRole('button', { name: /^Advanced/, expanded: false }).click();
	const seed = creator.getByRole('textbox', { name: 'Seed', exact: true });
	await seed.scrollIntoViewIfNeeded();
	await expect(seed).toBeInViewport();
	await expect(create).toBeInViewport();
	await creator.getByRole('button', { name: /^Advanced/, expanded: true }).click();
	step('Advanced expands over a scrolling page, with Create fixed');
	// Phones and short landscape scroll the same page; the create action never leaves the viewport.
	for (const [width, height] of [
		[390, 844],
		[844, 390]
	] as const) {
		await page.setViewportSize({ width, height });
		await expect.poll(scrolls).toBe(true);
		await body.evaluate((el) => el.scrollTo(0, 200));
		expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		await expect(create).toBeInViewport();
		await body.evaluate((el) => el.scrollTo(0, 0));
	}
	step('390x844 and 844x390: the page scrolls with the action in place');
	finish();
});

test('studio demo: Create without a key opens Connect, Escape restores focus and Back closes a sheet', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await openDemo(page);
	// ---- B10: sheets ----
	// T1 P0: Create without a key -> the Connect sheet replaces it (8afef4f)
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const creator = page.getByRole('region', { name: 'New character', exact: true });
	// With a fine pointer New character opens ready to type its description (checked before fill() moves focus).
	await expect(
		creator.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toBeFocused();
	await creator.getByLabel('Character name (optional)', { exact: true }).fill('Elf archer');
	await creator
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('a cheerful elf archer');
	await creator.getByRole('button', { name: 'Create character', exact: true }).click();
	await page.waitForFunction(
		() => document.querySelector('dialog[open] h2')?.textContent === 'Connect PixelLab'
	);
	await expect(
		page.getByRole('button', { name: 'Connect', exact: true })
	).toHaveAccessibleDescription(
		/^Connecting starts generation for Elf archer\. 8 directions · Low top-down · 64 px · Standing only Estimated .+ gens$/
	);
	step('Create without a key opens Connect (P0 sheet chaining)');
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('dialog[open]'));
	// Canceling Connect returns to New character with its input; leaving that returns focus to what opened it.
	await expect(creator.getByLabel('Character name (optional)', { exact: true })).toHaveValue(
		'Elf archer'
	);
	await page
		.locator('.experience-header')
		.getByRole('button', { name: /^Back to / })
		.focus();
	await page.keyboard.press('Escape');
	await expect(creator).toHaveCount(0);
	assert.ok(
		await page.evaluate(() => document.activeElement?.classList.contains('project-btn')),
		'focus back on the menu button'
	);
	step('Esc closes, focus returns to the opener (P2-3)');
	await page.getByRole('button', { name: 'Export' }).first().click();
	await page.locator('dialog[open]').waitFor();
	await page.goBack();
	await page.waitForFunction(() => !document.querySelector('dialog[open]'));
	const base = test.info().project.use.baseURL!;
	assert.ok(page.url().startsWith(base), page.url());
	step('browser back closes the sheet, stays in the app (P2-2)');
	finish();
});

test('studio demo: move views offer only their directions, call out items without frames and take arrow keys', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	await openDemo(page);
	await pickItem(page, 'Wizard hat'); // the hat has no north frames in the walk
	// ---- B10: move views (T1 P1-1) ----
	await inspectStage(page);
	await page.locator('.canvas-bar select').selectOption('cross-punch');
	for (const d of ['east', 'north', 'west'])
		assert.ok(
			await page
				.locator('.canvas-bar')
				.getByRole('button', { name: `Face ${d}` })
				.isDisabled(),
			`cross punch ${d} disabled`
		);
	assert.equal(
		await page
			.locator('.canvas-bar')
			.getByRole('button', { name: 'Face south' })
			.getAttribute('aria-pressed'),
		'true'
	);
	await page.getByRole('button', { name: 'All directions', exact: true }).click();
	await expectDirectionGrid(page, ['south'], 1);
	await page.getByRole('button', { name: 'Enlarge Cross punch facing South', exact: true }).click();
	const enlargedPunch = page.locator('dialog.image-viewer[open]');
	await expect(enlargedPunch.locator('.viewer-canvas')).toBeVisible();
	await expect(
		enlargedPunch.getByRole('button', { name: 'Open in image editor…', exact: true })
	).toHaveCount(0);
	await enlargedPunch.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'All directions', exact: true }).click();
	await page.locator('.canvas-bar select').selectOption('walk');
	await page.locator('.canvas-bar').getByRole('button', { name: 'Face north' }).click();
	await page.locator('.stage-note', { hasText: 'Wizard hat' }).waitFor();
	assert.ok(
		await page.locator('.stage-note').getByRole('button', { name: 'Make your own' }).isVisible()
	);
	await page.locator('.canvas-bar').getByRole('button', { name: 'Face south' }).click();
	assert.equal(await page.locator('.stage-note').count(), 0);
	step('cross punch is south only; a worn item without north frames is called out (P1-1)');

	// ---- T2: arrow keys in segmented controls ----
	await page.locator('.canvas-bar').getByRole('button', { name: 'Face south' }).focus();
	await page.keyboard.press('ArrowRight');
	assert.equal(
		await page
			.locator('.canvas-bar')
			.getByRole('button', { name: 'Face east' })
			.getAttribute('aria-pressed'),
		'true'
	);
	assert.ok(
		await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Face east')
	);
	step('arrow keys move the direction segmented control');
	await page
		.getByRole('dialog', { name: 'View frames', exact: true })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	finish();
});

test('studio demo: production hides developer rigs and their disclosure', async ({
	context,
	page
}) => {
	const finish = await demoGuard(context);
	// Open the Studio first so the app creates its database before the dev rig is added.
	await openDemo(page);
	const idb = (
		put: {
			id: string;
			savedAt: string;
			manifest: { format: string; name: string };
			origin: string;
		} | null
	) =>
		page.evaluate(async (put) => {
			const q = indexedDB.open('pixeldoll');
			const db = await new Promise<IDBDatabase>((resolve, reject) => {
				q.onsuccess = () => resolve(q.result);
				q.onerror = () => reject(q.error);
			});
			const t = db.transaction('projects', 'readwrite');
			if (put) t.objectStore('projects').put(put, put.id);
			else t.objectStore('projects').delete('rig-e2edevrig00');
			await new Promise<void>((resolve, reject) => {
				t.oncomplete = () => resolve();
				t.onabort = () => reject(t.error);
			});
			db.close();
		}, put);
	await idb({
		id: 'rig-e2edevrig00',
		savedAt: '',
		manifest: { format: CURRENT_FORMAT, name: 'E2E dev rig' },
		origin: 'dev'
	});
	await page.reload();
	await page.locator('.project-btn').click();
	const projectMenu = page.locator('#project-menu');
	await expect(projectMenu).toBeVisible();
	await expect(projectMenu.getByText('Developer rigs', { exact: true })).toHaveCount(0);
	await expect(projectMenu.getByText('E2E dev rig', { exact: true })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await idb(null);
	step('production hides developer rigs and their disclosure');
	finish();
});

// ---- B10: other sizes ----
for (const [name, viewport] of [
	['phone', { width: 375, height: 812 }],
	['landscape', { width: 812, height: 375 }]
] as const)
	test.describe(`studio demo ${name}`, () => {
		test.use({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
		test(`${name}: Outfits, Random look and Redo stay reachable`, async ({ context, page: p }) => {
			const finish = await demoGuard(context);
			await openDemo(p);
			// Redo lives in the bar (shown once there is something to redo), except on phone layouts, where it moves
			// into More.
			if (!(await p.locator('.experience.phone-layout').count()))
				await expect(p.locator('.header-redo')).toBeAttached();
			else {
				await p.getByRole('button', { name: 'More options', exact: true }).click();
				await expect(
					p.locator('#experience-options').getByRole('button', { name: /^Redo/ })
				).toBeVisible();
				await p.keyboard.press('Escape');
			}
			// Random look is reachable from Equipped's menu at every size.
			await p
				.locator('#wardrobe-list')
				.evaluate((list) => list.scrollTo({ top: 0, behavior: 'instant' }));
			await p.locator('.overview-head').hover();
			await p.getByRole('button', { name: 'More actions for Equipped', exact: true }).click();
			await p.getByRole('menuitem', { name: 'Random look', exact: true }).click();
			await p.keyboard.press('Escape');
			// Narrow phones keep Undo in More.
			if (await p.locator('.header-undo').isVisible())
				assert.ok(
					await p.getByRole('button', { name: /^Undo Random look/ }).isEnabled(),
					`${name}: random look`
				);
			else {
				await p.getByRole('button', { name: 'More options', exact: true }).click();
				await expect(
					p.locator('#experience-options').getByRole('button', { name: /^Undo Random look/ })
				).toBeEnabled();
				await p.keyboard.press('Escape');
			}
			await equipmentMode(p, 'Outfits');
			const addLook = p.getByRole('button', { name: 'Save current look' });
			const addLookBounds = await addLook.boundingBox();
			await addLook.click();
			const [list, input, save, cancel] = await Promise.all(
				[
					p.locator('.outfits .rows'),
					p.getByRole('textbox', { name: 'Outfit name' }),
					p.getByRole('button', { name: 'Save', exact: true }),
					p.locator('.outfits').getByRole('button', { name: 'Cancel', exact: true })
				].map((control) => control.boundingBox())
			);
			expect(input!.x).toBeCloseTo(list!.x);
			expect(input!.y).toBeCloseTo(addLookBounds!.y);
			expect(input!.height).toBeCloseTo(addLookBounds!.height);
			expect(cancel!.x + cancel!.width).toBeCloseTo(list!.x + list!.width);
			expect(input!.x + input!.width + 8).toBeCloseTo(save!.x);
			expect(save!.x + save!.width + 8).toBeCloseTo(cancel!.x);
			const focusClearance = await p
				.getByRole('textbox', { name: 'Outfit name' })
				.evaluate((field) => {
					const ring = getComputedStyle(field);
					return {
						available:
							field.getBoundingClientRect().left -
							field.closest('.panel-list')!.getBoundingClientRect().left,
						required: parseFloat(ring.outlineWidth) + parseFloat(ring.outlineOffset)
					};
				});
			expect(focusClearance.available).toBeGreaterThanOrEqual(focusClearance.required);
			await p.locator('input[aria-label="Outfit name"]').fill('Phone look');
			await p.getByRole('button', { name: 'Save', exact: true }).click();
			await p.locator('.row', { hasText: 'Phone look' }).waitFor();
			step(`${name}: Outfits, Random look and Redo reachable (P1-2)`);
			finish();
		});
	});

test.describe('studio demo tablet', () => {
	test.use({
		viewport: { width: 768, height: 1024 },
		deviceScaleFactor: 2,
		isMobile: true,
		hasTouch: true
	});
	test('tablet portrait: preview and wardrobe stay separate and nothing covers the character', async ({
		context,
		page: p
	}) => {
		const finish = await demoGuard(context);
		await openDemo(p);
		assert.ok(await p.locator('.slot-tiles').first().isVisible(), 'tablet: wardrobe tiles visible');
		const box = await p.locator('.world-stage').boundingBox(),
			rail = await p.locator('.equipment-rail').boundingBox();
		assert.ok(
			box && rail && (box.x + box.width <= rail.x + 1 || box.y + box.height <= rail.y + 1),
			`tablet: preview and wardrobe do not overlap ${JSON.stringify({ box, rail })}`
		);
		await equipmentGroup(p, 'Head');
		await p.locator('.item-tile', { hasText: 'Steel helmet' }).click();
		assert.equal(await p.locator('.drawer, .drawer-scrim').count(), 0);
		step(
			'tablet portrait: preview and wardrobe remain separate, nothing covers the character (P1-3)'
		);
		finish();
	});
});

// IndexedDB writes started while a page unloads may never finish, so an edit inside the 400 ms autosave delay must survive.
test('an outfit edit survives an immediate reload inside the autosave delay', async ({ page }) => {
	await page.route('https://*.pixellab.ai/**', (route) => route.abort());
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/#/');
	const hat = page.locator('.equipment-scroll').getByRole('button', { name: /^Wizard hat(,|$)/ });
	const worn = (await hat.getAttribute('aria-pressed')) === 'true' ? 'false' : 'true';
	await page.locator('.equipment-scroll .item-tile', { hasText: 'Wizard hat' }).click();
	await expect(hat).toHaveAttribute('aria-pressed', worn);
	// A page-initiated reload 20 ms later lost the edit every time before the localStorage snapshot (page.reload() did not).
	const loaded = page.waitForEvent('load');
	// A snapshot of a character deleted in another tab is swept when the character list loads.
	await page.evaluate(() => {
		localStorage.setItem('pixeldoll.unsaved.rig-deleted-elsewhere', '{}');
		setTimeout(() => location.reload(), 20);
	});
	await loaded;
	await enterStudio(page);
	await expect(hat).toHaveAttribute('aria-pressed', worn);
	expect(
		await page.evaluate(() =>
			Object.keys(localStorage).filter((k) => k.startsWith('pixeldoll.unsaved.'))
		)
	).toEqual([]); // saved, then cleared
});

// The unload snapshot replaces the saved dress state (never merges it), so a reset or removal survives too.
test('a color reset survives an immediate reload inside the autosave delay', async ({ page }) => {
	await page.route('https://*.pixellab.ai/**', (route) => route.abort());
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/#/');
	// The first palette tile (Character: Shirt) opens its choices in the shared color picker.
	const shirtTile = page.locator('.color-sections .color-tile').first();
	const colorPicker = page.locator('#color-picker');
	const azure = () => colorPicker.locator('.swatch[aria-label="azure"]');
	await equipmentMode(page, 'Colors');
	await shirtTile.click();
	await azure().click();
	await expect(azure()).toHaveAttribute('aria-checked', 'true');
	await reloadStudio(page); // azure is now the saved state (openProject awaits the save)
	await equipmentMode(page, 'Colors');
	await shirtTile.click();
	await expect(azure()).toHaveAttribute('aria-checked', 'true');
	await colorPicker.locator('.swatch').first().click();
	await expect(azure()).toHaveAttribute('aria-checked', 'false');
	const loaded = page.waitForEvent('load');
	await page.evaluate(() => {
		setTimeout(() => location.reload(), 20);
	});
	await loaded;
	await enterStudio(page);
	await equipmentMode(page, 'Colors');
	await shirtTile.click();
	await expect(azure()).toHaveAttribute('aria-checked', 'false');
});

test('Inspector animation stays stable and eight-direction previews fit the panel', async ({
	page
}) => {
	await page.route('https://api.pixellab.ai/**', (route) => route.abort());
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/#/');
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	await page.getByRole('textbox', { name: 'Describe the item', exact: true }).waitFor();
	await page.getByRole('button', { name: /^Back to / }).click();
	// The copy is another character, so it opens on its standing move: pick the animated one this test watches.
	await selectPlaybackClip(page, 'walk');
	await pickItem(page, 'Red cape');
	let inspector = await selectedItemDetails(page);
	async function checkFrames() {
		const geometry: string[] = [],
			pixels: string[] = [];
		for (let frame = 0; frame < 8; frame++) {
			await page.waitForTimeout(110); // Authored playback continues while the item sheet is open.
			// One browser call per sample (it was ~12 round trips): the same boxes, read in the same instant.
			const sample = await inspector.evaluate((sheet) => {
				const box = (el: Element) => {
					const r = el.getBoundingClientRect();
					return { x: r.x, y: r.y, width: r.width, height: r.height };
				};
				const strip = sheet.querySelector('.window-views')!,
					sprites = [...strip.querySelectorAll('canvas')];
				return {
					strip: box(strip),
					actions: box(sheet.querySelector('.item-move')!),
					sprites: sprites.map(box),
					pixels: sprites[0].toDataURL()
				};
			});
			geometry.push(JSON.stringify(sample.strip), JSON.stringify(sample.actions));
			pixels.push(sample.pixels);
			// getBoundingClientRect gives a hidden element a zero box (boundingBox() gave null), so require real size.
			for (const b of [sample.strip, ...sample.sprites])
				expect(b.width * b.height).toBeGreaterThan(0);
			for (const b of sample.sprites) {
				expect(b.x).toBeGreaterThanOrEqual(sample.strip.x);
				expect(b.x + b.width).toBeLessThanOrEqual(sample.strip.x + sample.strip.width);
				expect(b.y).toBeGreaterThanOrEqual(sample.strip.y);
				expect(b.y + b.height).toBeLessThanOrEqual(sample.strip.y + sample.strip.height);
			}
		}
		expect(new Set(geometry.filter((_, i) => i % 2 === 0)).size).toBe(1);
		expect(new Set(geometry.filter((_, i) => i % 2 === 1)).size).toBe(1);
		expect(new Set(pixels).size).toBeGreaterThan(1);
	}
	await checkFrames();
	const southView = inspector.getByRole('button', {
		name: 'More options for Red cape facing South'
	});
	await southView.focus();
	await page.keyboard.press('Enter');
	await page.getByRole('menuitem', { name: 'Enlarge', exact: true }).press('Enter');
	const spritePreview = page.locator('dialog.image-viewer');
	await expect(spritePreview.locator('canvas')).toBeVisible();
	const itemPlayback = () =>
		southView.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
	const invokingFrame = await itemPlayback();
	// The move and the direction are pickers in the header; its moves menu opens over the viewer.
	const movePicker = spritePreview.getByRole('button', { name: /^Move: Walk/ });
	await movePicker.click();
	await expect(page.getByRole('menuitemradio', { name: 'Walk', exact: true })).toBeVisible();
	await page.keyboard.press('Escape');
	const facing = spritePreview.getByRole('combobox', { name: 'Direction', exact: true });
	await expect(facing).toHaveValue('south');
	// The move plays; Space pauses and plays it.
	const playback = spritePreview.getByRole('button', { name: /^(Pause|Play)$/ });
	await expect(playback).toHaveAccessibleName('Pause');
	await spritePreview.locator('.sheet-title').focus();
	await page.keyboard.press(' ');
	await expect(playback).toHaveAccessibleName('Play');
	// The arrows walk every direction, then on into the next move or state.
	await page.keyboard.press('ArrowRight');
	await expect(facing).toHaveValue('east');
	await page.keyboard.press('ArrowLeft');
	await expect(facing).toHaveValue('south');
	await facing.selectOption('east');
	await expect(spritePreview.getByRole('application')).toHaveAccessibleName(/^Red cape · East\./);
	// The image zooms from the keyboard and returns to its fit.
	const zoomShown = spritePreview.getByRole('button', { name: 'Fit to window', exact: true });
	const fitted = await zoomShown.textContent();
	await spritePreview.getByRole('application').focus();
	await page.keyboard.press('+');
	await expect(zoomShown).not.toHaveText(fitted!);
	await page.keyboard.press('0');
	await expect(zoomShown).toHaveText(fitted!);
	await expect(inspector).toBeVisible();
	const viewport = page.viewportSize()!;
	const previewBox = (await spritePreview.boundingBox())!;
	expect(Math.round(previewBox.width)).toBe(viewport.width);
	expect(Math.round(previewBox.height)).toBe(viewport.height);
	expect(await itemPlayback()).toEqual(invokingFrame);
	await page.keyboard.press('Escape');
	await expect(spritePreview).toHaveCount(0);
	await expect(southView).toBeFocused();
	await expect.poll(itemPlayback).not.toBe(invokingFrame);
	await southView.click();
	await page.getByRole('menuitem', { name: 'Enlarge', exact: true }).click();
	await expect(spritePreview).toBeVisible();
	await spritePreview.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(spritePreview).toHaveCount(0);
	await expect(southView).toBeFocused();
	await southView.click();
	await page.getByRole('menuitem', { name: 'Enlarge', exact: true }).click();
	await expect(spritePreview).toBeVisible();
	await page.goBack();
	await expect(spritePreview).toHaveCount(0);
	await expect(southView).toBeFocused();
	// Delete, in the item actions menu, asks in an alert over the details; Cancel keeps the item and the details open.
	await inspector.getByRole('button', { name: 'Item actions', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
	const deleteAlert = page.getByRole('alertdialog', { name: /^Move .+ to Trash\?$/ });
	await expect(deleteAlert.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(deleteAlert).toHaveCount(0);
	await expect(inspector).toBeVisible();
	await inspector.getByRole('button', { name: 'Close', exact: true }).click();
	await pickItem(page, 'Steel helmet');
	inspector = await selectedItemDetails(page);
	await expect(page.getByRole('alertdialog')).toHaveCount(0);

	await inspector.getByRole('button', { name: 'Close', exact: true }).click();

	// Disposable layout fixture: duplicate stored east artwork into the extra directions, without generation.
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await page.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: /Download ZIP/ }).click();
	const files = await unzip(new Uint8Array(readFileSync((await (await download).path())!)));
	const data = JSON.parse(new TextDecoder().decode(files.get('.pixeldoll/project.json')));
	data.manifest.rig.directions = [
		'south',
		'south-east',
		'east',
		'north-east',
		'north',
		'north-west',
		'west',
		'south-west'
	].map((id) => ({ id }));
	const added = ['south-east', 'north-east', 'north-west', 'south-west', 'west'];
	for (const it of data.manifest.items) {
		for (const layer of it.layers)
			for (const dirs of Object.values(layer.cells ?? {}) as Record<string, unknown>[]) {
				for (const dir of added) dirs[dir] = dirs.east ?? dirs.south;
			}
		// Coverage follows the copied artwork.
		const covered = new Set<string>(it.coverage);
		for (const key of it.coverage ?? []) {
			const [anim, dir, cell] = key.split('/');
			const from = it.layers[0].cells[anim]?.east ? 'east' : 'south';
			if (dir === from) for (const to of added) covered.add(`${anim}/${to}/${cell}`);
		}
		if (it.coverage) it.coverage = [...covered];
	}
	files.set('.pixeldoll/project.json', new TextEncoder().encode(JSON.stringify(data)));
	const bytes = await zip([...files].map(([name, data]) => ({ name, data })));
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await page.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'eight-directions.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(bytes)
	});
	await page.getByRole('img', { name: 'Character import preview' }).waitFor();
	await page
		.getByRole('dialog', { name: 'Import from file', exact: true })
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	await expect(playbackPicker(page)).toHaveAttribute('value', 'default'); // a new character, standing again
	await selectPlaybackClip(page, 'walk');
	await pickItem(page, 'Red cape');
	inspector = await selectedItemDetails(page);
	await expect(inspector.locator('.window-views canvas')).toHaveCount(8);
	await checkFrames();
	await inspector.getByRole('button', { name: 'Close', exact: true }).click();
	await inspectStage(page);
	await page.getByRole('button', { name: 'All directions', exact: true }).click();
	for (const viewport of [
		{ width: 1440, height: 900 },
		{ width: 900, height: 768 },
		{ width: 375, height: 812 },
		{ width: 812, height: 375 }
	]) {
		await page.setViewportSize(viewport);
		await expectDirectionGrid(
			page,
			[
				'north-west',
				'north',
				'north-east',
				'west',
				null,
				'east',
				'south-west',
				'south',
				'south-east'
			],
			3
		);
	}
	const east = page.getByRole('button', { name: 'More options for Walk facing East', exact: true });
	await east.click();
	await page.getByRole('menuitem', { name: 'Enlarge', exact: true }).click();
	const enlargedEast = page.locator('dialog.image-viewer[open]');
	await expect(enlargedEast.getByRole('application')).toHaveAccessibleName(/East/);
	await enlargedEast.locator('.sheet-title').press('Control+Alt+i');
	await expect(enlargedEast).toBeVisible();
	await enlargedEast.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(east).toBeFocused();
	await expect(page.locator('.all-dirs')).toBeVisible();
	await page.getByRole('button', { name: 'All directions', exact: true }).click();
	// At the smallest desktop breakpoint both sidebars leave only 476px for the stage.
	// The toolbar itself fitted before this fix, but its Move label collapsed and overlapped the directions.
	await page.setViewportSize({ width: 900, height: 768 });
	const controls = page.locator('.canvas-bar');
	await expect(controls.getByRole('combobox', { name: 'Direction', exact: true })).toBeVisible();
	const moveBox = (await controls
		.getByRole('combobox', { name: 'Move', exact: true })
		.boundingBox())!;
	const dirBox = (await controls
		.getByRole('combobox', { name: 'Direction', exact: true })
		.boundingBox())!;
	expect(moveBox.width).toBeGreaterThan(50);
	expect(moveBox.x + moveBox.width).toBeLessThanOrEqual(dirBox.x);
	await page.setViewportSize({ width: 1440, height: 560 }); // Constrain the modal so its details actually need scrolling.
	inspector = await selectedItemDetails(page);
	const header = inspector.locator('.sheet-head'),
		top = (await header.boundingBox())!.y;
	const content = inspector.locator('.sheet-body');
	await content.hover();
	await page.mouse.wheel(0, 2000);
	await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	expect((await header.boundingBox())!.y).toBe(top);
	await inspector.getByRole('button', { name: 'Close', exact: true }).click();
	await pickItem(page, 'Wizard hat');
	await inspectStage(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole('button', { name: 'All directions', exact: true }).click();
	const warning = page.locator('.stage-note');
	await expect(warning).toBeVisible();
	const warningBox = (await warning.boundingBox())!;
	const firstView = (await page
		.getByRole('button', { name: 'More options for Walk facing North-west', exact: true })
		.boundingBox())!;
	expect(firstView.y).toBeGreaterThanOrEqual(warningBox.y + warningBox.height);
	const art = page.locator('.stage-art');
	await art.hover();
	await page.mouse.wheel(0, 1000);
	const toolbar = (await page.locator('.canvas-bar').boundingBox())!;
	await expect
		.poll(async () => {
			const lastView = (await page
				.getByRole('button', { name: 'More options for Walk facing South-east', exact: true })
				.boundingBox())!;
			return lastView.y + lastView.height;
		})
		.toBeLessThanOrEqual(toolbar.y);
});

test('desktop resize keeps preview controls and customization reachable across panels', async ({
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
	await openStudio(page, '/#/');
	for (const viewport of [
		{ width: 700, height: 650 },
		{ width: 600, height: 600 },
		{ width: 1440, height: 900 }
	]) {
		await page.setViewportSize(viewport);
		for (const mode of ['Wardrobe', 'Colors', 'Outfits', 'Moves'] as const) {
			await equipmentMode(page, mode);
			await expect(page.locator('.equipment-rail')).toBeVisible();
			const controls = (await page
				.getByRole('toolbar', { name: 'Preview controls' })
				.boundingBox())!;
			expect(controls.x).toBeGreaterThanOrEqual(0);
			expect(controls.x + controls.width).toBeLessThanOrEqual(viewport.width);
			expect(controls.y + controls.height).toBeLessThanOrEqual(viewport.height);
		}
		await equipmentMode(page, 'Wardrobe');
		await pickItem(page, 'Steel helmet');
		const item = await selectedItemDetails(page);
		await expect(item.locator('.sheet-title')).toHaveText('Steel helmet');
		await item.getByRole('button', { name: 'Close', exact: true }).click();
	}
});

test('New item Enhance describes the item alone at its canvas size, then Undo restores it', async ({
	page,
	context
}) => {
	const enhanced: Record<string, unknown>[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 1 }
				}
			});
		if (path.endsWith('/enhance-pixen-prompt')) {
			enhanced.push(route.request().postDataJSON());
			return route.fulfill({
				json: { enhanced_prompt: 'A battered iron helmet with a riveted brim' }
			});
		}
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key');
	});
	await openStudio(page, '/#/');
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	const navigation = settings.getByRole('navigation', { name: 'Settings', exact: true });
	await navigation.getByRole('button', { name: 'Item', exact: true }).click();
	const suggestions = settings.getByRole('region', { name: 'Prompt suggestions', exact: true });
	const titles = suggestions.getByRole('textbox', { name: /^Title: \d+$/ });
	const prompts = suggestions.getByRole('textbox', { name: /^Prompt \(English\): \d+$/ });
	// Each row's fields name that row, so rows are told apart by their names alone.
	await expect(titles.first()).toHaveAccessibleName('Title: 1');
	await expect(titles.last()).toHaveAccessibleName(`Title: ${await titles.count()}`);
	const crownTitle = titles.last();
	const crownPrompt = prompts.last();
	await crownTitle.fill('studioSlots.labels.head');
	await crownPrompt.fill('a bright gold crown with blue gems');
	await crownPrompt.press('Tab');
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	const item = creationPanel(page, 'New item');
	const prompt = item.getByRole('textbox', { name: 'Describe the item', exact: true });
	// A phone keyboard can shrink the visual viewport without changing the layout viewport.
	const viewport = page.viewportSize()!;
	await page.setViewportSize({ width: 390, height: 844 });
	await prompt.focus();
	await page.evaluate(() => {
		Object.defineProperty(visualViewport, 'height', { value: 500, configurable: true });
		Object.defineProperty(visualViewport, 'offsetTop', { value: 38, configurable: true });
		visualViewport!.dispatchEvent(new Event('resize'));
	});
	try {
		const action = item.getByRole('button', { name: 'Make item', exact: true });
		await expect
			.poll(async () => {
				const { y, height } = (await action.boundingBox())!;
				return y + height;
			})
			.toBeLessThanOrEqual(538);
		await expect(prompt).toBeFocused();
	} finally {
		await page.evaluate(() => {
			Reflect.deleteProperty(visualViewport!, 'height');
			Reflect.deleteProperty(visualViewport!, 'offsetTop');
			visualViewport!.dispatchEvent(new Event('resize'));
		});
		await page.setViewportSize(viewport);
	}
	// All suggestions are visible, and titles typed by the user are literal.
	const ideas = item.getByRole('group', { name: 'Ideas', exact: true });
	await expect(ideas.getByRole('button')).toHaveText([
		'iron knight helmet',
		'hood',
		'wizard hat',
		'studioSlots.labels.head'
	]);
	await ideas.getByRole('button', { name: 'studioSlots.labels.head', exact: true }).click();
	await expect(prompt).toHaveValue('a bright gold crown with blue gems');
	// While the prompt holds an idea, the others stay to swap; typing your own hides them.
	await ideas.getByRole('button', { name: 'hood', exact: true }).click();
	await expect(prompt).toHaveValue('hood');
	await prompt.fill('iron helmet');
	await expect(ideas).toHaveCount(0);
	await item.getByRole('button', { name: 'Enhance', exact: true }).click();
	await expect(prompt).toHaveValue('A battered iron helmet with a riveted brim');
	expect(enhanced).toHaveLength(1);
	const body = enhanced[0] as { image_size: { width: number; height: number } };
	expect(body).toMatchObject({ description: 'iron helmet', no_background: true });
	expect(body.image_size.width % 4).toBe(0);
	expect(body.image_size.height % 4).toBe(0);
	await item.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(prompt).toHaveValue('iron helmet');
	await expect(prompt).toBeFocused();
	// The slot tiles are one radio group: one Tab stop, and the arrow keys choose.
	const slots = item.getByRole('radiogroup', { name: 'Slot', exact: true });
	const head = slots.getByRole('radio', { name: 'Head', exact: true });
	await expect(head).toBeChecked();
	await head.focus();
	await page.keyboard.press('ArrowDown');
	await expect(head).not.toBeChecked();
	await expect(slots.getByRole('radio', { checked: true })).toBeFocused();
	// Every screen shows at least five slots at once, each wide enough to tap.
	for (const [width, height] of [
		[320, 568],
		[568, 320],
		[1280, 800]
	]) {
		await page.setViewportSize({ width, height });
		await expect
			.poll(() =>
				slots.evaluate((row) => {
					const { left, right } = row.getBoundingClientRect();
					return [...row.children].filter((slot) => {
						const box = slot.getBoundingClientRect();
						return box.left >= left && box.right <= right && box.width >= 44 && box.height >= 44;
					}).length;
				})
			)
			.toBeGreaterThanOrEqual(5);
	}
});

test('Enhance keeps a custom move and its settings', async ({ page, context }, info) => {
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 1 }
				}
			});
		if (path.endsWith('/enhance-animation-v3-prompt'))
			return route.fulfill({
				json: { enhanced_prompt: 'Sway gently, weight shifting side to side' }
			});
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	const action = move.getByRole('combobox', { name: 'Action', exact: true });
	await action.selectOption('custom');
	const description = move.getByRole('textbox', { name: 'Describe the motion', exact: true });
	await description.fill('Sway gently');
	const loop = move.getByRole('switch', { name: 'Loop', exact: true });
	const looping = await loop.isChecked();
	await loop.click();
	await move.getByRole('button', { name: 'Enhance', exact: true }).click();
	await expect(description).toHaveValue('Sway gently, weight shifting side to side');
	await expect(action).toHaveValue('custom');
	await expect(loop).toBeChecked({ checked: !looping });
});

test('New move offers edited and added prompts in the action picker', async ({ page }, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		const ids = ['idle', 'walk', 'run', 'slash', 'hurt', 'death', 'cast'];
		localStorage.setItem(
			'pixeldoll.promptSuggestions.v1',
			JSON.stringify({
				move: {
					edits: Object.fromEntries(ids.map((id) => [id, { prompt: `${id}, edited` }])),
					added: [{ id: 'u_hop', title: 'Hop', prompt: 'hop in place' }]
				}
			})
		);
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	const action = move.getByRole('combobox', { name: 'Action', exact: true });
	const description = move.getByRole('textbox', { name: 'Describe the motion', exact: true });
	await expect(action).toHaveValue('');
	// The description comes first, before any action is chosen.
	await expect(description).toBeVisible();
	await action.selectOption('prompt:run');
	await expect(description).toHaveValue('run, edited');
	await action.selectOption('prompt:u_hop');
	await expect(description).toHaveValue('hop in place');
	await expect(move.getByRole('button', { name: /^Generate Hop in\b/ })).toBeVisible();
	// Browsing a saved prompt and a ready-made action keeps what was typed for the custom action.
	await action.selectOption('custom');
	await description.fill('spin twice');
	await action.selectOption('prompt:u_hop');
	await expect(description).toHaveValue('hop in place');
	await action.selectOption('sprint');
	await action.selectOption('custom');
	await expect(description).toHaveValue('spin twice');
});

test('turning Loop off keeps the chosen gait action', async ({ page }, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		// Run first, so the sheet opens on it without it being picked.
		localStorage.setItem(
			'pixeldoll.promptSuggestions.v1',
			JSON.stringify({ move: { order: ['run', 'idle', 'walk', 'slash', 'hurt', 'death', 'cast'] } })
		);
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	const action = move.getByRole('combobox', { name: 'Action', exact: true });
	await action.selectOption('run');
	await move.getByRole('switch', { name: 'Loop', exact: true }).uncheck();
	await expect(action).toHaveValue('run');
	await expect(move.getByRole('switch', { name: 'Loop', exact: true })).not.toBeChecked();
	await expect(move.getByRole('button', { name: /^Generate Run/ })).toBeVisible();
});

const templateFixtureDetail = {
	id: 'offline-repair-fixture',
	template_id: 'mannequin',
	size: { width: 64, height: 64 },
	rotation_urls: Object.fromEntries(
		DIRECTIONS.map((dir) => [dir, `https://example.com/${dir}.png`])
	)
};

const savedWalkV3 = { route: 'v3', motion: 'template-action:v3:walk' };

async function openTemplateMoves(page: Page, context: BrowserContext, info: TestInfo) {
	const posts: string[] = [];
	// Set to hold the free character read that names the body, until the test releases it.
	let heldProbe: Promise<void> | undefined;
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (request.method() === 'POST') posts.push(path);
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 1 }
				}
			});
		if (request.method() === 'GET' && path.includes('/characters/')) {
			await heldProbe;
			return route.fulfill({ json: templateFixtureDetail });
		}
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);

	// The demo's clips name the PixelLab templates they were made from, which prove a body. An edit lands in the shown and
	// the stored character alike, since the screens read both; it answers which clips still prove one.
	const editRig = (change: 'unproven body' | 'Walk saved with V3') =>
		page.evaluate(
			async ({ change, savedWalk }) => {
				const statePath = '/src/studio/state.svelte.ts',
					dbPath = '/src/lib/store/db.ts';
				const { doc, flushSave, store } = (await import(
					statePath
				)) as typeof import('../../src/studio/state.svelte.ts');
				const db = (await import(dbPath)) as typeof import('../../src/lib/store/db.ts');
				const edit = ({ rig }: StoredProject['manifest']) => {
					for (const clip of rig.animations)
						if (change === 'unproven body') delete clip.source?.template_animation_id;
						else if (clip.id === 'walk')
							for (const source of Object.values(clip.sources!)) Object.assign(source!, savedWalk);
				};
				await flushSave();
				const record = (await db.get<StoredProject>('projects', doc.id))!;
				edit(record.manifest);
				await db.put('projects', doc.id, record);
				const manifest = structuredClone(store.project!.manifest);
				edit(manifest);
				store.project = { ...store.project!, manifest };
				await flushSave();
				const stored = (await db.get<StoredProject>('projects', doc.id))!;
				return [store.project, stored].flatMap(({ manifest }) =>
					manifest.rig.animations
						.filter((clip) => clip.source?.template_animation_id)
						.map(({ id }) => id)
				);
			},
			{ change, savedWalk: savedWalkV3 }
		);
	const redraw = creationPanel(page, 'Redraw Walk');
	const replaceWalk = redraw.getByRole('button', { name: /^Replace Walk views/ });
	const openRedraw = async () => {
		await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
		return openClipTool(page, /^Redraw/);
	};
	const closeRedraw = async (clipWindow: Locator) => {
		await page.getByRole('button', { name: 'Back to Walk', exact: true }).click();
		await clipWindow.getByRole('button', { name: 'Close', exact: true }).click();
	};
	const openHeldRedraw = async () => {
		let release!: () => void;
		heldProbe = new Promise<void>((resolve) => (release = resolve));
		const probe = page.waitForRequest(
			(request) =>
				request.method() === 'GET' &&
				new URL(request.url()).pathname.endsWith(`/characters/${templateFixtureDetail.id}`)
		);
		const clipWindow = await openRedraw();
		const request = await probe;
		await expect(replaceWalk).toBeDisabled();
		return {
			clipWindow,
			answer: async () => {
				release();
				const response = await request.response();
				expect(response?.ok()).toBe(true);
				await response!.finished();
			}
		};
	};
	return { posts, editRig, redraw, replaceWalk, openRedraw, closeRedraw, openHeldRedraw };
}

async function expectRedrawChoice(
	fixture: Awaited<ReturnType<typeof openTemplateMoves>>,
	choice: 'model' | 'custom'
) {
	const { posts, redraw, replaceWalk, openRedraw, closeRedraw, openHeldRedraw } = fixture;
	const { clipWindow, answer } = await openHeldRedraw();
	let expectChoice: () => Promise<void>;
	if (choice === 'model') {
		const model = modelPicker(redraw);
		if (!(await model.isVisible())) await redraw.getByRole('button', { name: /^Advanced/ }).click();
		await model.selectOption('pixminimax');
		await expect(replaceWalk).toBeDisabled();
		expectChoice = () => expect(model).toHaveAttribute('value', 'pixminimax');
		await expectChoice();
	} else {
		await redraw.getByRole('button', { name: 'Use as custom action', exact: true }).click();
		const description = redraw.getByRole('textbox', {
			name: 'Describe the replacement',
			exact: true
		});
		await expect(description).toBeVisible();
		const prompt = await description.inputValue();
		expect(prompt.trim()).not.toBe('');
		expectChoice = () => expect(description).toHaveValue(prompt);
	}
	await answer();
	// Neither choice can be mixed with the kept views of the saved V3 Walk.
	await expect(replaceWalk).toBeDisabled();
	await expect(replaceWalk).toHaveAccessibleDescription(
		/The kept directions use a different motion/
	);
	await expectChoice();
	const directions = redraw.getByRole('group', { name: 'Directions to redraw' });
	const selected = directions.getByRole('button', { pressed: true });
	await expect(selected).toHaveCount(2);
	for (const name of ['North direction', 'South direction'])
		await directions.getByRole('button', { name, exact: true }).click();
	const expectAllViews = async () => {
		await expect(selected).toHaveCount(4);
		await expect(replaceWalk).toBeEnabled();
		await expectChoice();
	};
	await expectAllViews();
	await closeRedraw(clipWindow);
	const reopened = await openRedraw();
	await expectAllViews();
	await closeRedraw(reopened);
	expect(posts).toEqual([]);
}

test('New move switches actions and compatible models without losing the custom draft', async ({
	page,
	context
}, info) => {
	const fixture = await openTemplateMoves(page, context, info);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const { store } = await import(path);
		const project = store.project;
		const manifest = structuredClone(project.manifest);
		const { rig } = manifest;
		const base = manifest.items.find((item: { id: string }) => item.id === rig.baseItem);
		const directions = rig.directions as { id: string }[];
		const sources = Object.fromEntries(
			directions.map(({ id }) => {
				const image: string = base.layers[0].cells.walk[id][1];
				return [
					id,
					{ route: 'import', reference: image, measured: [rig.rest[id].keypoints] }
				] as const;
			})
		);
		base.layers[0].cells.seated = Object.fromEntries(
			Object.entries(sources).map(([dir, view]) => [dir, [view.reference]])
		);
		rig.animations.push({
			id: 'seated',
			name: 'Seated',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }],
			sources
		});
		store.project = { ...project, manifest };
	});
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	const picker = move.getByRole('combobox', { name: 'Action', exact: true });
	const description = move.getByRole('textbox', { name: 'Describe the motion', exact: true });
	await expect(picker).toHaveValue('');
	await expect(move.getByRole('button', { name: /^Generate / })).toBeDisabled();
	await picker.selectOption('getting-up');
	await expect(picker.locator('option:checked')).toHaveText('Getting up · 5 frames');
	await expect(description).toHaveCount(0);
	await expect(move.getByRole('switch', { name: 'Loop', exact: true })).not.toBeChecked();
	await move.getByRole('button', { name: /^Advanced/ }).click();
	await move
		.getByRole('textbox', { name: 'Animation wording (optional)', exact: true })
		.fill('Eyes looking down');
	await expect(move.getByRole('button', { name: /^Generate Getting up/ })).toBeEnabled();
	await move.getByRole('button', { name: 'Use as custom action', exact: true }).click();
	await expect(description).toHaveValue(/.+\nEyes looking down/);
	await picker.selectOption('two-punch-combo');
	await expect(picker.locator('option:checked')).toHaveText('Two-punch combo · 16 frames');
	const model = modelPicker(move);
	await model.open();
	await expect(model.menu.locator('[value="v3"]')).toHaveAttribute('aria-disabled', 'true');
	await page.keyboard.press('Escape');
	await expect(picker).toHaveValue('two-punch-combo');
	await picker.selectOption('sprint');
	// Without a Skeleton V3 clip, Sprint defaults to V3, which held its facing where PixMiniMax turned side-on.
	await expect(model).toHaveAttribute('value', 'v3');
	await model.selectOption('pixminimax');
	await model.selectOption('v3');
	await expect(picker).toHaveValue('sprint');
	await model.selectOption('pixminimax');
	await expect(picker).toHaveValue('sprint');
	await expect(move.getByRole('switch', { name: 'Loop', exact: true })).toBeChecked();
	await move.getByRole('button', { name: 'Use as custom action', exact: true }).click();
	await expect(picker).toHaveValue('custom');
	await expect(description).toHaveValue('full sprinting');
	await expect(move.getByRole('switch', { name: 'Loop', exact: true })).toBeChecked();
	await description.fill('softly spring left');
	await picker.selectOption('two-punch-combo');
	await expect(description).toHaveCount(0);
	await picker.selectOption('custom');
	await expect(description).toHaveValue('softly spring left');

	// Picking a saved move restores the model it was made with, and leaving it keeps the custom draft.
	await page.evaluate(async (savedWalk) => {
		const path = '/src/studio/state.svelte.ts';
		const { store } = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
		const walk = store.project!.manifest.rig.animations.find(({ id }) => id === 'walk')!;
		for (const source of Object.values(walk.sources!)) Object.assign(source!, savedWalk);
	}, savedWalkV3);
	await model.selectOption('pixminimax');
	await picker.selectOption('walk');
	// Picking a saved move redraws it on the same screen.
	await expect(move.getByRole('button', { name: /^Replace Walk views/ })).toBeVisible();
	await expect(model).toHaveAccessibleName(/V3/);
	await expect(model).not.toHaveAccessibleName(/Skeleton/);
	await picker.selectOption('custom');
	await expect(model).toHaveAccessibleName(/PixMiniMax/);
	await expect(description).toHaveValue('softly spring left');
	// A Walk drawn from its own description redraws from that description, never PixelLab's Walk, and stays selected
	// while its text is edited; Custom action then brings back the new move.
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const { store } = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
		const walk = store.project!.manifest.rig.animations.find(({ id }) => id === 'walk')!;
		for (const source of Object.values(walk.sources!))
			Object.assign(source!, { route: 'v3', motion: 'v3:walking backwards with head down' });
	});
	await picker.selectOption('walk');
	const described = move;
	const describedAction = picker;
	await expect(move.getByRole('button', { name: /^Replace Walk views/ })).toBeVisible();
	const replacement = described.getByRole('textbox', {
		name: 'Describe the replacement',
		exact: true
	});
	await expect(describedAction).toHaveValue('walk');
	await expect(replacement).toHaveValue('walking backwards with head down');
	await expect(described.getByRole('button', { name: /^Advanced/ })).toContainText(
		'Short moves · V3'
	);
	await replacement.fill('walking backwards with head held low');
	await expect(describedAction).toHaveValue('walk');
	await describedAction.selectOption('custom');
	await expect(description).toHaveValue('softly spring left');

	// A custom action asks how it starts and offers a matching State beside the text.
	const offer = move.getByRole('button', { name: 'Start from Seated', exact: true });
	const sources = move.getByRole('radiogroup', { name: 'Starting pose', exact: true });
	const standing = sources.getByRole('radio', { name: 'Standing', exact: true });
	const seated = sources.getByRole('radio', { name: 'Seated', exact: true });
	await description.fill('Start seated: Actually start standing, then sit.');
	await expect(description).toHaveAccessibleDescription(/What pose should this move start in\?/);
	await expect(offer).toHaveCount(0);
	const prompt = 'Start seated, then wave one hand.';
	await description.fill(prompt);
	// The whole action shows above the footer without scrolling, and typing keeps the keyboard.
	await expect(offer).toBeInViewport({ ratio: 1 });
	const [action, footer] = await Promise.all([
		offer.boundingBox(),
		move.locator('.creation-foot').boundingBox()
	]);
	expect(action!.y + action!.height).toBeLessThanOrEqual(footer!.y);
	await expect(description).toBeFocused();
	await expect(standing).toHaveAttribute('aria-checked', 'true');
	await offer.click();
	// Start from shows the State it picked, with focus on it.
	await expect(seated).toHaveAttribute('aria-checked', 'true');
	await expect(seated).toBeFocused();
	await expect(seated).toBeInViewport();
	await expect(description).toHaveValue(prompt);
	await expect(offer).toHaveCount(0);
	// An explicit Standing is a choice too, so the offer stays gone.
	await standing.click();
	await expect(standing).toHaveAttribute('aria-checked', 'true');
	await expect(seated).toHaveAttribute('aria-checked', 'false');
	await expect(description).toHaveValue(prompt);
	await expect(offer).toHaveCount(0);

	// An untouched Redraw on a character whose body only the free probe names keeps this unsent draft: the saved move
	// the probe restores by itself is no edit.
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(move).toHaveCount(0);
	expect(await fixture.editRig('unproven body')).toEqual([]);
	const { clipWindow, answer } = await fixture.openHeldRedraw();
	await answer();
	await expect(fixture.replaceWalk).toBeEnabled();
	await fixture.closeRedraw(clipWindow);
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await expect(description).toHaveValue(prompt);
	await expect(standing).toHaveAttribute('aria-checked', 'true');
	expect(fixture.posts).toEqual([]);

	// A model picked while the probe is held stays picked: restoring a Walk saved with V3 does not undo it.
	expect(await fixture.editRig('Walk saved with V3')).toEqual([]);
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(move).toHaveCount(0);
	await expectRedrawChoice(fixture, 'model');
});

test('Redraw keeps a custom action chosen before the character lookup finishes and after reopening', async ({
	page,
	context
}, info) => {
	const fixture = await openTemplateMoves(page, context, info);
	expect(await fixture.editRig('unproven body')).toEqual([]);
	expect(await fixture.editRig('Walk saved with V3')).toEqual([]);
	await equipmentMode(page, 'Moves');
	await expectRedrawChoice(fixture, 'custom');
});

test('a picked template registers an unlinked character before requesting motion', async ({
	page,
	context
}, info) => {
	const motionBodies: Record<string, unknown>[] = [];
	const characterId = '00000000-0000-4000-8000-000000000001';
	let standingZip: Uint8Array | undefined;
	let registrations = 0;
	let standingReady = false;
	const registrationSeeds: number[] = [];
	let openProgress = () => {};
	const progressOpened = new Promise<void>((resolve) => (openProgress = resolve));
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 1 }
				}
			});
		if (request.method() === 'POST' && path.endsWith('/create-character-v3')) {
			registrations++;
			const body = request.postDataJSON();
			registrationSeeds.push(body.seed);
			expect(body.n_directions).toBe(4);
			expect(body.template_id).toBe('mannequin');
			const images = { south: body.reference_image, ...body.direction_images };
			expect(Object.keys(images).sort()).toEqual(['east', 'north', 'south', 'west']);
			if (registrations === 1) {
				// Answered once the test has opened the progress, so the instant failure cannot replace the toast first.
				await progressOpened;
				return route.fulfill({ status: 500, json: { detail: 'Unknown registration outcome' } });
			}
			standingZip = await zip([
				{ name: 'metadata.json', data: new TextEncoder().encode('{}') },
				...Object.entries<{ base64: string }>(images).map(([direction, image]) => ({
					name: `rotations/${direction}.png`,
					data: Buffer.from(image.base64.replace(/^data:[^,]+,/, ''), 'base64')
				}))
			]);
			return route.fulfill({ json: { character_id: characterId } });
		}
		if (request.method() === 'GET' && path.endsWith('/zip') && standingZip)
			return route.fulfill({ contentType: 'application/zip', body: Buffer.from(standingZip) });
		if (request.method() === 'GET' && path.includes('/characters/'))
			return route.fulfill({
				json: {
					...templateFixtureDetail,
					id: characterId,
					status: standingReady ? 'completed' : 'processing'
				}
			});
		if (request.method() === 'POST' && path.endsWith('/characters/animations'))
			motionBodies.push(request.postDataJSON() as Record<string, unknown>);
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);
	await page.evaluate(async () => {
		const studioPath = '/src/studio/state.svelte.ts';
		const dbPath = '/src/lib/store/db.ts';
		const s = await import(studioPath);
		const db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id);
		rec.character.id = '';
		rec.manifest.rig.directions = [{ id: 'south' }];
		for (const [direction, rest] of Object.entries(rec.manifest.rig.rest))
			if (direction !== 'south') Object.assign(rest as object, { registrationOnly: true });
		await db.put('projects', rec.id, rec);
		await s.openProject(rec.id);
	});
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	const picker = move.getByRole('combobox', { name: 'Action', exact: true });
	await picker.selectOption('getting-up');
	await expect(
		move.getByText('Includes 0.25 gens to register this character with PixelLab.')
	).toBeVisible();
	await page.getByRole('button', { name: /^Back to / }).click();
	expect(registrations).toBe(0);
	expect(motionBodies).toHaveLength(0);
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await picker.selectOption('getting-up');
	const generate = move.getByRole('button', { name: /^Generate Getting up/ });
	const fullPrice = (await generate.locator('.creation-estimate').innerText())
		.replace('·', '')
		.trim();
	await generate.click();
	// Generating returns to Moves; the toast opens the move's progress.
	const progress = page.getByRole('dialog', { name: 'New move', exact: true });
	const showProgress = page.locator('.toast').getByRole('button', { name: 'Show progress' });
	await showProgress.click();
	openProgress();
	const registerAgain = progress.getByRole('button', { name: /^Register again/ });
	await expect(registerAgain).toBeVisible();
	expect(registrations).toBe(1);
	expect(motionBodies).toHaveLength(0);
	// New setup opens New move on the failed move's input.
	await progress.locator('[data-trail="move.newSetup"]').click();
	await generate.click();
	// It stops at once, waiting for Register again, so its start toast goes with it; the failed row opens the progress.
	await page.getByRole('button', { name: /^Getting up Failed/ }).click();
	await expect(registerAgain).toContainText(fullPrice);
	expect(registrations).toBe(1);
	await registerAgain.click();
	await expect(
		progress.getByText(/PixelLab could not verify the registered standing views/)
	).toBeVisible();
	await expect(progress.getByRole('button', { name: 'Continue with paid results' })).toHaveCount(0);
	expect(registrations).toBe(2);
	expect(new Set(registrationSeeds).size).toBe(2);
	expect(motionBodies).toHaveLength(0);
	standingReady = true;
	const retry = progress.getByRole('button', { name: /^Try again/ });
	await expect(retry).toContainText(/~[\d.]+ gens/);
	await retry.click();
	await expect.poll(() => motionBodies.length, { timeout: 15_000 }).toBeGreaterThan(0);
	expect(registrations).toBe(2);
	// The motion request names the template, not the prompt, and asks for no described action or frame count.
	for (const body of motionBodies)
		expect(body).toMatchObject({
			mode: 'skeleton-v3',
			character_id: characterId,
			template_animation_id: 'getting-up',
			animation_name: 'getting-up'
		});
	expect(motionBodies.some((body) => (body.directions as string[]).includes('south'))).toBe(true);
	expect(motionBodies[0]).not.toHaveProperty('action_description');
	expect(motionBodies[0]).not.toHaveProperty('frame_count');
});

test('New item submits with Ctrl+Enter or Cmd+Enter without replacing plain Return', async ({
	page
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixeldoll.creation.items', JSON.stringify({ method: 'skel' }));
	});
	await openStudio(page, '/#/');
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	const item = creationPanel(page, 'New item');
	await expect(page.locator('#world-stage')).toHaveAttribute('data-slot-mark', /south/);
	await expect(modelPicker(item)).toBeHidden();
	await item.getByRole('button', { name: /^Advanced/ }).click();
	await expect(modelPicker(item)).toHaveAttribute('value', 'automatic');
	await item.getByRole('button', { name: /^Advanced/ }).click();
	const prompt = item.getByRole('textbox', { name: 'Describe the item', exact: true });
	const make = item.getByRole('button', { name: /^Make/ });
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	await prompt.fill('   ');
	await prompt.press('Control+Enter');
	await expect(make).toBeDisabled();
	await expect(connect).toHaveCount(0);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole('button', { name: 'Facing: South', exact: true }).click();
	await expect(page.locator('#world-stage')).toHaveAttribute('data-slot-mark', /east/);
	const choose = page.waitForEvent('filechooser');
	const drop = item.getByRole('button', { name: 'Add image', exact: true });
	await drop.click();
	const dropHeight = (await drop.boundingBox())!.height;
	expect(dropHeight).toBeGreaterThanOrEqual(44);
	expect(dropHeight).toBeLessThan(64);
	const artwork = makeImg(16, 16);
	const filename = `${'festival-hat-revision-'.repeat(6)}reference.png`;
	for (let column = 1; column < 13; column++)
		artwork.data.set([20, 150, 24, 255], (16 + column) * 4);
	await (
		await choose
	).setFiles({
		name: filename,
		mimeType: 'image/png',
		buffer: Buffer.from(await encodePngBytes(artwork))
	});
	const attachment = item.getByRole('button', {
		name: 'Choose a different reference image',
		exact: true
	});
	const thumbnail = attachment.locator('.reference-thumbnail');
	await expect(thumbnail).toHaveAttribute('viewBox', '1 1 12 1');
	expect(
		await thumbnail.evaluate(
			(svg: SVGSVGElement) => svg.viewBox.baseVal.width * svg.getScreenCTM()!.a
		)
	).toBeGreaterThan(dropHeight);
	await expect(attachment.locator('image')).toHaveAttribute('width', '16');
	await expect(attachment).toHaveAccessibleDescription(new RegExp(filename.replace('.', '\\.')));
	await expect(item.getByRole('status').filter({ hasText: 'Reference attached.' })).toBeAttached();
	const attachmentHeight = (await attachment.boundingBox())!.height;
	expect(attachmentHeight).toBe(80);
	const dimensions = attachment.getByText('16 × 16 px', { exact: true });
	const name = attachment.getByText(filename, { exact: true });
	const label = item.getByText('Reference (optional)', { exact: true });
	const foreground = await name.evaluate((file) => getComputedStyle(file).color);
	await expect(label).toHaveCSS('color', foreground);
	await expect(label.getByText('(optional)', { exact: true })).not.toHaveCSS('color', foreground);
	for (const width of [320, 1440]) {
		await page.setViewportSize({ width, height: 844 });
		const dimensionsBox = (await dimensions.boundingBox())!;
		const attachmentBox = (await attachment.boundingBox())!;
		expect(dimensionsBox.x + dimensionsBox.width).toBeLessThan(
			attachmentBox.x + attachmentBox.width
		);
		const nameBox = (await name.boundingBox())!;
		expect(dimensionsBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height);
		expect(dimensionsBox.x).toBeCloseTo(nameBox.x);
		expect(await dimensions.evaluate((size) => size.scrollWidth === size.clientWidth)).toBe(true);
		expect(await name.evaluate((file) => file.scrollWidth > file.clientWidth)).toBe(true);
	}
	const square = makeImg(54, 53);
	square.data.fill(255);
	await item.locator('.reference input[type=file]').setInputFiles({
		name: 'square.png',
		mimeType: 'image/png',
		buffer: Buffer.from(await encodePngBytes(square))
	});
	await expect(attachment).toContainText('54 × 53 px');
	await expect(attachment).toHaveCSS('height', `${attachmentHeight}px`);
	await expect(item.getByRole('button', { name: 'Remove reference' })).toHaveCSS(
		'height',
		`${attachmentHeight}px`
	);
	expect((await thumbnail.boundingBox())!.height).toBeLessThan(attachmentHeight);
	await item.locator('.reference input[type=file]').setInputFiles({
		name: filename,
		mimeType: 'image/png',
		buffer: Buffer.from(await encodePngBytes(artwork))
	});
	await expect(attachment).toContainText(filename);
	await page.setViewportSize({ width: 390, height: 844 });
	await prompt.fill('a leather hat');
	await prompt.press('Enter');
	await expect(prompt).toHaveValue('a leather hat\n');
	await expect(item).toBeVisible();
	await expect(make).toBeEnabled();
	await prompt.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
	await prompt.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, repeat: true });
	await expect(connect).toHaveCount(0);
	for (const shortcut of ['Control+Enter', 'Meta+Enter']) {
		await prompt.press(shortcut);
		await expect(connect).toBeVisible();
		// Connect opens over New item, which is still there, as it was, once Connect closes.
		await connect.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(prompt).toHaveValue('a leather hat\n');
		await expect(attachment).toContainText(filename);
		await expect(make).toContainText(/~\d+ gens/);
	}
	await page.setViewportSize({ width: 844, height: 390 });
	await prompt.focus();
	const index = item.getByRole('navigation', { name: 'Sections' });
	await expect(index).toHaveCount(0);
	// The index returns after this click. It must not shift Remove under the pointer when the prompt blurs.
	await item.getByRole('button', { name: 'Remove reference', exact: true }).click();
	await expect(drop).toBeFocused();
	await expect(index).toBeVisible();
	expect((await drop.boundingBox())!.height).toBeCloseTo(dropHeight);
	await item
		.getByRole('radiogroup', { name: 'Slot', exact: true })
		.getByRole('radio', { name: 'Main hand', exact: true })
		.click();
	// Main hand plans its own method, so its reference fits the padded weapon canvas.
	await expect(drop).toHaveAccessibleDescription(/Max 96 × 96 px/);
	const sword = makeImg(192, 64);
	sword.data.fill(255);
	await item.locator('.reference input[type=file]').setInputFiles({
		name: 'sword.png',
		mimeType: 'image/png',
		buffer: Buffer.from(await encodePngBytes(sword))
	});
	await expect(attachment).toContainText('96 × 32 px');
	await expect(attachment).toHaveCSS('height', `${attachmentHeight}px`);
});

test('canceling Connect preserves generation drafts and discards the pending action', async ({
	page
}) => {
	const paidRequests: string[] = [];
	await page.route('https://api.pixellab.ai/**', async (route) => {
		if (
			route.request().method() === 'GET' &&
			new URL(route.request().url()).pathname === '/v2/balance'
		) {
			await route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 0 }
				}
			});
		} else {
			paidRequests.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
			await route.abort();
		}
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/#/');
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	const item = creationPanel(page, 'New item');
	const slots = item.getByRole('radiogroup', { name: 'Slot', exact: true });
	await slots.getByRole('radio', { name: 'Main hand', exact: true }).click();
	await item
		.getByRole('textbox', { name: 'Describe the item', exact: true })
		.fill('a silver sword');
	await item.getByRole('radio', { name: 'azure', exact: true }).click();
	await expect(item.getByRole('button', { name: /^Make/ })).toContainText(/~\d+(?:\.\d+)? gens/);
	await expect(
		item.getByText(
			'If automatic checks flag issues, you can keep the item. Paid retries and repairs require your approval.',
			{ exact: true }
		)
	).toBeVisible();
	await item.getByRole('button', { name: /^Make/ }).click();
	await page
		.getByRole('dialog', { name: 'Connect PixelLab' })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	// Left and opened again from the same category, New item has its input back.
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(item).toHaveCount(0);
	await newItem(page, 'Head');
	await expect(item.getByRole('textbox', { name: 'Describe the item', exact: true })).toHaveValue(
		'a silver sword'
	);
	// The pressed category decides the slot, even when the kept input had moved to another.
	await expect(slots.getByRole('radio', { name: 'Head', exact: true })).toBeChecked();
	await expect(item.getByRole('radio', { name: 'azure', exact: true })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	await page.getByRole('button', { name: /^Back to / }).click();

	// A user-defined slot and the default color can have identical labels. Both shortcuts must work.
	await page.getByRole('button', { name: 'Add slot', exact: true }).click();
	const addSlot = page.getByRole('dialog', { name: 'Add slot', exact: true });
	await addSlot.getByRole('textbox', { name: 'Slot name', exact: true }).fill('Any color');
	await addSlot.getByRole('button', { name: 'Create slot', exact: true }).click();
	await newItem(page, 'Any color');
	const shortcuts = item.locator('.creation-recap').getByRole('button', { name: 'Any color' });
	await expect(shortcuts).toHaveCount(2);
	await shortcuts.last().click();
	await expect(item.getByRole('radio', { name: 'Any', exact: true })).toBeFocused();
	await shortcuts.first().click();
	await expect(slots.getByRole('radio', { name: 'Any color', exact: true })).toBeFocused();
	await page.getByRole('button', { name: /^Back to / }).click();

	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const character = page.getByRole('region', { name: 'New character', exact: true });
	const broad = character
		.getByRole('radiogroup', { name: 'Build', exact: true })
		.getByRole('radio', { name: 'Broad', exact: true });
	await character
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('a cheerful elf archer');
	await broad.click();
	await character.getByRole('radio', { name: 'Top-down 8', exact: true }).click();
	await character.getByRole('radio', { name: '96', exact: true }).click();
	await character
		.getByRole('textbox', { name: 'Character name (optional)', exact: true })
		.fill('Archer draft');
	await character.getByRole('button', { name: 'Create character', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Connect PixelLab' })).toBeVisible();
	// Back from Connect returns to New character, which keeps every choice.
	await page.goBack();
	await expect(page.getByRole('dialog', { name: 'Connect PixelLab' })).toHaveCount(0);
	await expect(
		character.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('a cheerful elf archer');
	await expect(broad).toBeChecked();
	await expect(character.getByRole('radio', { name: 'Top-down 8', exact: true })).toBeChecked();
	await expect(character.getByRole('radio', { name: '96', exact: true })).toBeChecked();
	await expect(
		character.getByRole('textbox', { name: 'Character name (optional)', exact: true })
	).toHaveValue('Archer draft');
	// Leaving keeps the draft without asking; closing Connect already dropped its pending creation.
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(character).toHaveCount(0);

	// Connecting later must not start the character generation canceled above.
	await openAccount(page);
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab' });
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('synthetic-manual-qa-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await page.locator('.project-btn').click();
	await expect(page.getByRole('menuitem', { name: 'PixelLab account', exact: true })).toContainText(
		'42 gens'
	);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(paidRequests).toEqual([]);
	await page.locator('.project-btn').click();
	await page.getByRole('menuitem', { name: 'Character selection', exact: true }).click();
	await page
		.locator('.character-rows .character-row')
		.filter({ has: page.locator('strong').getByText('Adventurer Demo', { exact: true }) })
		.click();
	await page.locator('.customize-action').click();
	await expect(page.locator('.project-btn .name-text')).toHaveText('Adventurer Demo');
	// The page heading names the character outside the menu button (a heading cannot sit inside a button).
	await expect(page.getByRole('heading', { level: 1, name: 'Adventurer' })).toHaveCount(1);
	await expect(page.locator('.project-btn h1')).toHaveCount(0);
});

test('closing Connect before its code loads still discards the pending action', async ({
	page
}) => {
	const paidRequests: string[] = [];
	await page.route('https://api.pixellab.ai/**', async (route) => {
		if (
			route.request().method() === 'GET' &&
			new URL(route.request().url()).pathname === '/v2/balance'
		) {
			await route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 0 }
				}
			});
		} else {
			paidRequests.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
			await route.abort();
		}
	});
	// Hold the Connect sheet's chunk so the sheet closes before ConnectSheet ever mounts.
	let release!: () => void,
		connectFetches = 0;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(/\/ConnectSheet-[\w-]+\.js$/, async (route) => {
		connectFetches++;
		await held;
		await route.continue();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/#/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const character = page.getByRole('region', { name: 'New character', exact: true });
	await character
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('a cheerful elf archer');
	await character
		.getByRole('textbox', { name: 'Character name (optional)', exact: true })
		.fill('Archer draft');
	await character.getByRole('button', { name: 'Create character', exact: true }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect.poll(() => connectFetches).toBeGreaterThan(0);
	await page.goBack();
	release();
	// Back closed only the Connect level: New character stays, and is left here.
	await expect(character).toBeVisible();
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(character).toHaveCount(0);

	// Connecting later must not start the character generation abandoned above.
	await openAccount(page);
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab' });
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('synthetic-manual-qa-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0); // a revived action would open its progress sheet here
	await page.locator('.project-btn').click();
	await expect(page.getByRole('menuitem', { name: 'PixelLab account', exact: true })).toContainText(
		'42 gens'
	);
	await page.keyboard.press('Escape');
	expect(paidRequests).toEqual([]);
});

// CI shards are contiguous slices of the test order. This heavy test (about 28 s) is registered among light tests, away
// from its two stale-review variants at the end and from the studio demo and Inspector tests above; heavy neighbors share
// one slow shard (docs/testing/test-performance.md).
test('free item color matching is offline, scoped, persistent and preserves saved recolors and warnings', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	context.on('request', (r) => {
		if (r.url().startsWith('https://api.pixellab.ai/')) requests.push(r.method());
	});
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const fixture = await freePaletteFixture(page),
		pane = await selectedItemDetails(page);
	const eligibility = await page.evaluate(async (id) => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p),
			item = s.store.project.manifest.items.find((it: { id: string }) => it.id === id);
		return {
			route: item.route,
			key: item.key,
			dressed: !!item.dressed.west,
			frames: s.store.project.manifest.rig.animations.find((a: { id: string }) => a.id === 'walk')
				.sources.west.keypoints.length
		};
	}, fixture.itemId);
	expect(eligibility).toMatchObject({
		route: 'skeleton-pose',
		key: 'green',
		dressed: true,
		frames: 8
	});
	await openItemSection(pane, 'Quality');
	const action = pane.getByRole('button', { name: /^Match colors in \S+ view$/ });
	await expect(action).toBeVisible();
	await expect(action).toContainText('Matches 2 pixels in 2 frames to the item’s palette.');
	await context.setOffline(true);
	await action.click();
	await expect(pane.getByText('Matched 2 pixels in 2 frames.', { exact: true })).toBeVisible();
	await expect(action).toHaveCount(0);
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		s.doc.rev++;
	});
	await expect(pane.getByText('Matched 2 pixels in 2 frames.', { exact: true })).toBeVisible();
	await context.setOffline(false);
	const after = await page.evaluate(async (id) => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p),
			projectPath = '/src/lib/store/project.ts',
			projectModule = await import(projectPath);
		const ctx = await projectModule.loadProject(s.doc.id),
			item = ctx.rec.manifest.items.find((it: { id: string }) => it.id === id),
			image = ctx.project.images.get(item.layers[0].cells.walk.west[0]);
		const unscoped = structuredClone(item.layers);
		for (const layer of unscoped) delete layer.cells.walk.west;
		return {
			materials: ctx.rec.manifest.materials,
			presets: ctx.rec.manifest.presets,
			variants: s.doc.variants,
			qa: item.qa,
			warnings: item.designWarnings,
			provenance: item.provenance,
			rig: ctx.rec.manifest.rig,
			unscoped,
			pixels: [...image.data.slice((40 * 96 + 40) * 4, (40 * 96 + 44) * 4)],
			audit: item.paletteRepairs,
			exportId: item.exportId as string,
			selected: s.ui.selected,
			anim: s.ui.anim,
			dir: s.ui.dir
		};
	}, fixture.itemId);
	for (const key of [
		'materials',
		'presets',
		'variants',
		'qa',
		'warnings',
		'provenance',
		'rig',
		'unscoped'
	] as const)
		expect(after[key]).toEqual(fixture[key]);
	expect(after.pixels).toEqual([
		128, 128, 128, 255, 240, 240, 240, 255, 192, 128, 96, 255, 16, 16, 16, 255
	]);
	expect(after).toMatchObject({ selected: fixture.itemId, anim: 'walk', dir: 'west' });
	expect(after.audit).toHaveLength(1);
	expect(after.audit[0]).toMatchObject({ version: 'neutral-owned-v1', anim: 'walk', dir: 'west' });
	await expect(pane.locator('.window-status')).toHaveText('Accepted');
	await reloadStudio(page);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async (id) => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		s.ui.anim = 'walk';
		s.ui.dir = 'west';
		s.pick(id);
	}, fixture.itemId);
	await selectedItemDetails(page);
	await expect(pane.locator('.window-status')).toHaveText('Accepted');
	await expect(pane.getByRole('button', { name: /^Match colors in \S+ view$/ })).toHaveCount(0);
	// The saved recolor survives: the item's colors live in the Colors tab, which Recolor in its actions menu opens.
	await pane.getByRole('button', { name: 'Item actions', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Recolor', exact: true }).click();
	await page
		.locator(`.color-sections [data-owner="${fixture.itemId}"] .color-tile`)
		.first()
		.click();
	await expect(
		page.locator('#color-picker').getByRole('radio', { name: 'azure', exact: true })
	).toHaveAttribute('aria-checked', 'true');
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Export', exact: true });
	await sheet.getByRole('radio', { name: /PNG \+ JSON/ }).click();
	const download = sheet.getByRole('button', { name: /^Download ZIP/ });
	await expect(download).toBeEnabled();
	const event = page.waitForEvent('download');
	await download.click();
	const file = await event,
		path = await file.path();
	expect(path).not.toBeNull();
	const entries = await unzip(new Uint8Array(readFileSync(path!)));
	const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')!)) as Manifest;
	const item = manifest.items.find(({ id }) => id === after.exportId)!;
	// The repair record stays in the editable project; the game file carries only the repaired art and its colors.
	expect(item.materials).toContain(`${item.id}_1`);
	expect(item).not.toHaveProperty('paletteRepairs');
	const palette = ({
		id: _id,
		owner: _owner,
		linkTo: _linkTo,
		...data
	}: Manifest['materials'][number]) => data;
	expect(manifest.materials.map(palette)).toEqual(fixture.materials.map(palette));
	expect(requests).toEqual([]);
});

// Synthetic keys only: exercise the production bundle without contacting PixelLab.
for (const initial of ['old-only', 'both'] as const) {
	test(
		'remembered key: ' + initial + ' uses only the shared name and Forget survives reload',
		async ({ page }) => {
			const shared = 'test-shared-key-1234';
			const legacy = 'test-legacy-key-5678';
			let requests = 0;
			await page.route('https://api.pixellab.ai/**', async (route) => {
				requests++;
				expect(route.request().method()).toBe('GET');
				expect(new URL(route.request().url()).pathname).toBe('/v2/balance');
				expect(route.request().headers().authorization).toBe('Bearer ' + shared);
				await route.fulfill({
					json: {
						subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
						credits: { usd: 0 }
					}
				});
			});
			await page.addInitScript(
				({ initial, shared, legacy }) => {
					localStorage.setItem('pixeldoll.agentKey', 'off');
					localStorage.setItem(
						'pixeldoll.tips',
						'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
					);
					localStorage.setItem('pixeldoll.visited', '1');
					if (sessionStorage.getItem('seeded')) return;
					sessionStorage.setItem('seeded', '1');
					if (initial === 'both') localStorage.setItem('pixellabApiKey', shared);
					localStorage.setItem('pixeldoll.apiKey', legacy);
					localStorage.setItem('pixellab-backpack:key-kept', 'other-app-legacy-key');
				},
				{ initial, shared, legacy }
			);
			await openStudio(page, '/#/');
			await expect(page.locator('.project-btn .name-text')).toHaveText('Adventurer Demo');
			await expect(page.locator('.world-actors').first()).toBeVisible();
			await page.locator('.project-btn').click();
			await page
				.getByRole('menuitem', {
					name: initial === 'old-only' ? 'Connect PixelLab…' : 'PixelLab account',
					exact: true
				})
				.click();
			const dialog = page.getByRole('dialog', {
				name: initial === 'old-only' ? 'Connect PixelLab' : 'PixelLab usage',
				exact: true
			});
			if (initial === 'old-only') {
				await expect(dialog.getByRole('button', { name: 'Forget key' })).toHaveCount(0);
				await expect(dialog.getByLabel('Paste your Secret API key', { exact: true })).toHaveValue(
					''
				);
				expect(requests).toBe(0);
			} else {
				await expect(dialog.getByText(/Connected and remembered/)).toBeVisible();
				expect(requests).toBeGreaterThan(0);
			}
			expect(
				await page.evaluate(() => [
					localStorage.getItem('pixellabApiKey'),
					localStorage.getItem('pixeldoll.apiKey')
				])
			).toEqual([initial === 'old-only' ? null : shared, legacy]);
			if (initial !== 'old-only') await dialog.getByRole('button', { name: 'Forget key' }).click();
			const beforeReload = requests;
			await reloadStudio(page);
			expect(
				await page.evaluate(() => [
					localStorage.getItem('pixellabApiKey'),
					localStorage.getItem('pixeldoll.apiKey'),
					localStorage.getItem('pixellab-backpack:key-kept')
				])
			).toEqual([null, legacy, 'other-app-legacy-key']);
			await page.locator('.project-btn').click();
			await expect(
				page.getByRole('menuitem', { name: 'Connect PixelLab…', exact: true })
			).toBeVisible();
			await page.keyboard.press('Escape');
			expect(requests).toBe(beforeReload);
		}
	);
}

test('setup and move drafts survive canceled connection and stay scoped to their character', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method());
		await route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/');
	await page.locator('.world-actors').first().waitFor();
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await page.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
	const downloading = page.waitForEvent('download');
	await page.getByRole('button', { name: /Download ZIP/ }).click();
	const files = await unzip(new Uint8Array(readFileSync((await (await downloading).path())!)));
	const data = JSON.parse(new TextDecoder().decode(files.get('.pixeldoll/project.json')));
	const m = data.manifest;
	m.name = 'Connection draft fixture';
	const poses = JSON.parse(readFileSync('dev-fixtures/s4rig/keypoints.json', 'utf8'));
	const { toApi } = await import('../../src/lib/rig/poses.ts');
	const body = m.items.find((i: { id: string }) => i.id === m.rig.baseItem).layers[0];
	m.rig.rest = {};
	for (const d of m.rig.directions.filter((d: { mirrorOf?: string }) => !d.mirrorOf)) {
		const keypoints = toApi(poses[`walk/${d.id}/0`], m.rig.cell);
		m.rig.rest[d.id] = { image: body.cells.walk[d.id][0], keypoints };
		for (const a of m.rig.animations) {
			a.sources ??= {};
			a.sources[d.id] = {
				route: 'skeleton-v3',
				keypoints: Array.from({ length: a.cells }, () => keypoints)
			};
		}
	}
	const vest =
		m.items.find((i: { id: string }) => i.id === 'vest_leather') ??
		m.items.find((i: { slot: string }) => i.slot === 'top_inner');
	body.cells.default = Object.fromEntries(
		Object.entries(m.rig.rest).map(([dir, rest]) => [dir, [(rest as { image: string }).image]])
	);
	m.rig.animations = m.rig.animations.filter((clip: { id: string }) => clip.id !== 'default');
	m.rig.animations.unshift({
		id: 'default',
		cells: 1,
		loop: true,
		frames: [{ cell: 0, ms: 100 }]
	});
	vest.route = 'skeleton-pose';
	vest.key = 'magenta';
	vest.dressed = Object.fromEntries(
		Object.entries(m.rig.rest).map(([d, r]) => [d, (r as { image: string }).image])
	);
	data.character = { id: 'offline-draft-fixture', looks: 'Stored offline test artwork' };
	files.set('.pixeldoll/project.json', new TextEncoder().encode(JSON.stringify(data)));
	const archive = await zip([...files].map(([name, data]) => ({ name, data })));
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await page.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'draft-fixture.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(archive)
	});
	await page.getByRole('img', { name: 'Character import preview', exact: true }).waitFor();
	await page
		.getByRole('dialog', { name: 'Import from file', exact: true })
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	await expect(page.locator('.project-btn')).toContainText(m.name);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.locator('.project-btn').click();
	await page.getByRole('menuitem', { name: 'Set up character…', exact: true }).click();
	const setup = page.getByRole('dialog', { name: 'Set up character', exact: true });
	await setup
		.getByRole('textbox', { name: /Existing appearance/ })
		.fill('Blue vest, bald, gray shorts');
	await setup.getByRole('button', { name: /^Register with PixelLab.*0\.25 gens$/ }).click();
	await page
		.getByRole('dialog', { name: 'Connect PixelLab' })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.locator('.project-btn').click();
	await page.getByRole('menuitem', { name: 'Set up character…', exact: true }).click();
	await expect(setup.getByRole('textbox', { name: /Existing appearance/ })).toHaveValue(
		'Blue vest, bald, gray shorts'
	);
	await setup.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await equipmentMode(page, 'Moves');
	// A set-up character never flashes the setup notice while its record is still being read.
	await page.evaluate(() => {
		const seen = window as unknown as { setupNoticeSeen?: boolean };
		seen.setupNoticeSeen = false;
		new MutationObserver(() => {
			if (document.body.textContent?.includes('set up this character’s pose rig'))
				seen.setupNoticeSeen = true;
		}).observe(document.body, { subtree: true, childList: true, characterData: true });
	});
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	const action = move.getByRole('combobox', { name: 'Action', exact: true });
	await expect(action).toBeVisible();
	expect(
		await page.evaluate(() => (window as unknown as { setupNoticeSeen?: boolean }).setupNoticeSeen)
	).toBe(false);
	await action.selectOption('cast');
	const description = move.getByRole('textbox', { name: /^Describe the (motion|replacement)$/ });
	await expect(description).toHaveCount(0);
	await move.getByRole('button', { name: 'Use as custom action', exact: true }).click();
	await expect(action).toHaveValue('custom');
	await description.fill('cast with a wide overhead sweep');
	await expect(move.getByRole('button', { name: /^Generate / })).toBeEnabled();
	await expect(move.getByText('Directions to redraw')).toHaveCount(0);
	await description.fill('jumping in place');
	await action.selectOption('cast');
	await expect(description).toHaveCount(0);
	await action.selectOption('custom');
	await expect(description).toHaveValue('jumping in place');
	await description.clear();
	await expect(move.getByRole('button', { name: /^Generate / })).toBeDisabled();
	await description.fill('jumping in place');
	const advanced = move.getByRole('button', { name: /^Advanced/ });
	await advanced.click();
	const model = modelPicker(move);
	const slider = move.getByRole('slider', { name: 'Frames' });
	await expect(model).toHaveAttribute('value', 'skeleton-v3');
	// The open list prices each model; the closed field keeps only the chosen use, and Generate shows the same price.
	await model.open();
	await expect(model.rows).toHaveCount(3);
	const listed = model.menu.locator('[value="pixminimax"]');
	await expect(listed).toHaveAccessibleName(/^Complex actions, PixMiniMax, ~\d+ gens/);
	await expect(model.menu.locator('[value="skeleton-v3"]')).toHaveAccessibleName(
		/^Pose-guided motion, Skeleton V3, .*Recommended/
	);
	await expect(model.menu.locator('[value="v3"]')).toHaveAccessibleName(/^Short moves, V3, /);
	const price = (await listed.locator('.row-price').textContent())!;
	await listed.click();
	await expect(model).toHaveAttribute('value', 'pixminimax');
	await expect(model).toContainText('Complex actions');
	await expect(move.getByRole('button', { name: /^Generate / })).toContainText(price);
	await model.selectOption('skeleton-v3');
	await slider.press('Home');
	await expect(slider).toHaveAttribute('aria-valuetext', '3 frames');
	await model.selectOption('pixminimax');
	await slider.press('End');
	await expect(slider).toHaveAttribute('aria-valuetext', '40 frames');
	await slider.press('ArrowLeft');
	await expect(slider).toHaveAttribute('aria-valuetext', '36 frames');
	await slider.press('End');
	await model.selectOption('v3');
	await expect(slider).toHaveAttribute('aria-valuetext', '16 frames');
	await slider.press('Home');
	await slider.press('ArrowRight');
	await expect(slider).toHaveAttribute('aria-valuetext', '6 frames');
	await move.getByRole('button', { name: 'Default (8 frames)', exact: true }).click();
	await expect(slider).toHaveAttribute('aria-valuetext', '8 frames');
	await model.selectOption('skeleton-v3');
	await expect(slider).toHaveAttribute('aria-valuetext', '8 frames');
	await expect(move.getByRole('checkbox', { name: new RegExp(vest.name) })).toHaveCount(0);
	// The s2 body stands on its frame's last row: the move warns and offers free room first, keeping every choice.
	await expect(move.getByText('The character may be cut off.')).toHaveCount(1);
	await expect(
		move.getByRole('button', { name: /Generate .* anyway/ })
	).toHaveAccessibleDescription(/The character may be cut off/);
	await move.getByRole('button', { name: 'Make room · Free', exact: true }).click();
	await expect(page.locator('.toast')).toContainText('Frame adjusted');
	await expect(move).not.toContainText('may be cut off');
	await expect(description).toHaveValue('jumping in place');
	await expect(move.getByRole('button', { name: /^Generate / })).toContainText('Connect PixelLab');
	await move.getByRole('button', { name: /^Generate / }).click();
	await page
		.getByRole('dialog', { name: 'Connect PixelLab' })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	// Connect opened over New move, which stays as it was.
	await expect(page.getByRole('dialog')).toHaveCount(0);
	const defaultsTab = await context.newPage();
	await defaultsTab.goto(page.url());
	await defaultsTab.evaluate(() => {
		localStorage.setItem('pixeldoll.creation.moves', JSON.stringify({ model: 'v3', frames: 6 }));
		localStorage.setItem('pixeldoll.creation.states', JSON.stringify({ model: 'pixen' }));
		localStorage.setItem('pixeldoll.creation.items', JSON.stringify({ method: 'anchor' }));
	});
	await defaultsTab.close();
	await expect(description).toHaveValue('jumping in place');
	await expect(model).toHaveAttribute('value', 'skeleton-v3');
	await expect(move.getByRole('checkbox', { name: new RegExp(vest.name) })).toHaveCount(0);
	await expect(action.locator('option[value="ride"]')).toHaveCount(0);
	await action.selectOption('cast');
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(move).toHaveCount(0);
	// New move keeps its input for the session; a new session opens on the creation defaults.
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await expect(action).toHaveValue('cast');
	await page.getByRole('button', { name: /^Back to / }).click();
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await action.selectOption('custom');
	await description.fill('A jump that starts low');
	await expect(slider).toHaveAttribute('aria-valuetext', '6 frames');
	await action.selectOption('cast');
	await expect(slider).toHaveAttribute('aria-valuetext', '8 frames');
	await move.getByRole('button', { name: /^Generate / }).click();
	await page
		.getByRole('dialog', { name: 'Connect PixelLab' })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	// Connect opened over New move, which stays as it was.
	await expect(action).toHaveValue('cast');
	await expect(slider).toHaveAttribute('aria-valuetext', '8 frames');
	await action.selectOption('custom');
	await expect(slider).toHaveAttribute('aria-valuetext', '6 frames');
	await advanced.click();
	await expect(model).toHaveAttribute('value', 'v3');
	await model.selectOption('pixminimax');
	await expect(move).toContainText(/Saved Frames is unavailable here.*Automatic \(8 frames\)/i);
	await model.selectOption('v3');
	await expect(slider).toHaveAttribute('aria-valuetext', '6 frames');
	await slider.press('Home');
	await action.selectOption('cast');
	await action.selectOption('custom');
	await expect(slider).toHaveAttribute('aria-valuetext', '4 frames');
	await model.selectOption('pixminimax');
	await page.getByRole('button', { name: /^Back to / }).click();
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await action.selectOption('custom');
	await description.fill('A jump that starts low');
	await expect(slider).toHaveAttribute('aria-valuetext', '6 frames');
	// Leaving asks nothing: the input stays for the session.
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(page.getByRole('alertdialog')).toHaveCount(0);
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	const clipWindow = await openClipTool(page, /^Redraw/);
	const redraw = creationPanel(page, 'Redraw Walk');
	if (!(await modelPicker(redraw).isVisible()))
		await redraw.getByRole('button', { name: /^Advanced/ }).click();
	await expect(modelPicker(redraw)).toHaveAttribute('value', 'skeleton-v3');
	// Back returns to the move's View and edit window.
	await page.getByRole('button', { name: 'Back to Walk', exact: true }).click();
	await clipWindow.getByRole('button', { name: 'Close', exact: true }).click();
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'New state…', exact: true }).click();
	const state = creationPanel(page);
	const pose = state.getByRole('textbox', { name: 'Describe the pose' });
	// A saved model other than the default opens Advanced, so its price is never a surprise.
	await expect(modelPicker(state)).toHaveAttribute('value', 'pixen');
	await modelPicker(state).selectOption('pro');
	await pose.fill('Crouch low');
	await expect(state.getByRole('button', { name: 'Create state', exact: true })).toHaveCount(0);
	await page.getByRole('button', { name: /^Back to /, exact: false }).click();
	// New state keeps its input for the session, the chosen model included.
	await page.getByRole('button', { name: 'New state…', exact: true }).click();
	await expect(pose).toHaveValue('Crouch low');
	await expect(modelPicker(state)).toHaveAttribute('value', 'pro');
	await page.getByRole('button', { name: /^Back to /, exact: false }).click();
	// Opened from a move, that input stays behind: the free copy never becomes a paid edit.
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	const stateSource = await openClipTool(page, /^Create state from/);
	await expect(pose).toHaveValue('');
	await expect(
		state.getByRole('button', { name: 'Create state', exact: true }).locator('.creation-estimate')
	).toHaveText('· Free');
	await page.getByRole('button', { name: 'Back to Walk', exact: true }).click();
	await stateSource.getByRole('button', { name: 'Close', exact: true }).click();
	await newItem(page, 'Head');
	const item = creationPanel(page, 'New item');
	await item.getByRole('button', { name: /^Advanced/ }).click();
	await expect(modelPicker(item)).toHaveAttribute('value', 'automatic');
	await page.keyboard.press('Escape');
	await expect(item).toHaveCount(0);
	// Opened again, New item keeps its input, Advanced left open included.
	await newItem(page, 'Head');
	await expect(modelPicker(item)).toHaveAttribute('value', 'automatic');
	await page.keyboard.press('Escape');
	await equipmentMode(page, 'Moves');
	await page.locator('.project-btn').click();
	await page.getByRole('menuitemradio', { name: 'Adventurer (demo)', exact: true }).click();
	// Wait for the switch itself: clicking Add a move before the demo replaced the fixture raced the load (the old flake).
	await expect(page.locator('.project-btn .name-text')).toHaveText('Adventurer Demo');
	await expect(page.locator('.move-list')).toBeVisible();
	// The draft stays with its character: the read-only demo offers no Add a move at all.
	await expect(page.getByRole('button', { name: 'New move…', exact: true })).toHaveCount(0);
	expect(requests).toEqual([]);
});

test('radio groups and tabs use one Tab stop and arrow selection', async ({ page, context }) => {
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixeldoll.export.engine', 'unknown-engine');
	});
	await openStudio(page, '/');
	await expect(page.locator('.world-actors').first()).toBeVisible();
	// The slot rail is section navigation with one Tab stop; Down arrow moves to and shows the next slot.
	const tabs = page.getByRole('navigation', { name: 'Equipment slots', exact: true });
	await expect(tabs.locator('[tabindex="0"]')).toHaveCount(1);
	await tabs.getByRole('button', { name: /^Head\b/ }).click();
	await tabs.getByRole('button', { name: /^Head\b/ }).focus();
	await page.keyboard.press('ArrowDown');
	await expect(tabs.getByRole('button', { name: /^Hair\b/ })).toBeFocused();
	await expect(tabs.getByRole('button', { name: /^Hair\b/ })).toHaveAttribute(
		'aria-current',
		'true'
	);
	await expect(tabs.locator('[tabindex="0"]')).toHaveCount(1);
	await page.keyboard.press('End');
	await expect(tabs.getByRole('button').last()).toBeFocused();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.keyboard.press('Home');
	await expect(tabs.getByRole('button').first()).toBeFocused();
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const engines = page.getByRole('group', { name: 'Export format', exact: true });
	await expect(engines.getByRole('radio', { name: 'PNG + JSON', exact: true })).toBeChecked();
	await expect(engines.getByRole('radio', { name: /Godot/ })).toBeEnabled();
	await engines.getByRole('radio', { name: /Godot/ }).focus();
	await expect(engines.getByRole('radio', { name: /Godot/ })).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(engines.getByRole('radio', { name: /Unity/ })).toBeFocused();
	await expect(engines.getByRole('radio', { name: /Unity/ })).toBeChecked();
	await page.keyboard.press('Tab');
	await expect(engines.getByRole('radio', { name: /Phaser/ })).not.toBeFocused();
	await page
		.getByRole('dialog', { name: 'Export', exact: true })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	// New character's trait chips are a radio group: one Tab stop, and arrows move and choose.
	const skin = page
		.getByRole('region', { name: 'New character', exact: true })
		.getByRole('radiogroup', { name: 'Skin', exact: true });
	await expect(skin.locator('[tabindex="0"]')).toHaveCount(1);
	await expect(skin.getByRole('radio', { name: 'Not set', exact: true })).toBeChecked();
	await skin.getByRole('radio', { name: 'Not set', exact: true }).focus();
	await page.keyboard.press('ArrowRight');
	const deepBrown = skin.getByRole('radio', { name: 'Deep brown', exact: true });
	await expect(deepBrown).toBeFocused();
	await expect(deepBrown).toBeChecked();
	await expect(skin.locator('[tabindex="0"]')).toHaveCount(1);
	await page.keyboard.press('Tab');
	await expect(deepBrown).not.toBeFocused();
});

test('draft review can inspect every generated move and only its available views', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const s = (
			window as unknown as {
				__studio: {
					ui: { playing: boolean; frame: number; anim: string; selected: string };
					doc: { id: string };
					store: { project: any; results: Record<string, unknown> };
					gens: unknown[];
					loadGens: () => Promise<void>;
				};
			}
		).__studio;
		await s.loadGens();
		s.ui.playing = false;
		s.ui.frame = 0;
		s.ui.anim = 'walk';
		const p = s.store.project,
			it = p.manifest.items.find((i: { slot: string }) => i.slot === 'head');
		s.gens.push({
			draft: {
				rigId: s.doc.id,
				spec: {
					id: it.id,
					name: 'Review fixture',
					slot: it.slot,
					prompt: 'hat',
					key: 'magenta',
					anims: ['walk', 'cross-punch'],
					dirs: ['south', 'east', 'north'],
					clipDirs: { walk: ['south', 'east', 'north'], 'cross-punch': ['south'] }
				},
				calls: [],
				keySwitched: false,
				log: []
			},
			input: { name: 'Review fixture', slot: it.slot, prompt: 'hat' },
			phase: 'review',
			status: 'Review'
		});
		s.store.results[it.id] = { cells: [], qa: null, g1: new Map(), preview: p };
		s.ui.selected = 'gen:' + it.id;
	});
	await reviewSelectedDraft(page);
	const review = page.locator('.gen');
	await expect(review.getByRole('button', { name: /^Generate again/ })).toContainText('~');
	await expect(
		review.getByText(
			'Generate again redraws the standing design in the character’s directions at the displayed estimate. Generate other moves separately after you like it. Further quality retries or repairs require another request.',
			{ exact: true }
		)
	).toBeVisible();
	await expect(review.getByRole('combobox', { name: 'Preview move', exact: true })).toHaveValue(
		'walk'
	);
	await expect(review.locator('.review-grid figure')).toHaveCount(4);
	const before = await review
		.locator('canvas')
		.first()
		.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
	await review
		.getByRole('combobox', { name: 'Preview move', exact: true })
		.selectOption('cross-punch');
	await expect(playbackPicker(page)).toHaveAttribute('value', 'cross-punch');
	await expect(review.locator('.review-grid figure')).toHaveCount(1);
	await expect(review.getByRole('img', { name: /facing south/ })).toBeVisible();
	expect(
		await review
			.locator('canvas')
			.first()
			.evaluate((c) => (c as HTMLCanvasElement).toDataURL())
	).not.toBe(before);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		(await import(path)).ui.anim = 'walk';
	});
	await expect(playbackPicker(page)).toHaveAttribute('value', 'walk');
	await expect(review.getByRole('combobox', { name: 'Preview move', exact: true })).toHaveValue(
		'walk'
	);
	await expect(review.locator('.review-grid figure')).toHaveCount(4);
	// Details must react to ledger-only completion; the draft itself does not change when usage arrives.
	await page.evaluate(() => {
		const w = window as unknown as {
			__studio: { ui: { selected: string }; gens: any[] };
			__queue: { recs: Map<string, any>; emit: () => void };
		};
		const g = w.__studio.gens.find((g) => 'gen:' + g.draft.spec.id === w.__studio.ui.selected);
		g.draft.calls = [
			{ kind: 'edit', cells: ['walk/south/0'], seed: 1, rerolls: 0, old: [], recId: 'spent-first' },
			{ kind: 'edit', cells: ['walk/east/0'], seed: 2, rerolls: 0, old: [], recId: 'spent-second' }
		];
		for (const [id, gens] of [
			['spent-first', 10],
			['spent-second', 0]
		] as const)
			w.__queue.recs.set(id, {
				id,
				label: id,
				method: 'POST',
				endpoint: '/synthetic',
				params: {},
				inputs: [],
				requestHash: id,
				state: 'done',
				createdAt: 1,
				nextAt: 0,
				attempts: 1,
				jobs: [],
				gens,
				usd: 0
			});
		w.__queue.emit();
	});
	await review.getByText('Details', { exact: true }).click();
	const spent = review.locator('dt:has-text("Spent") + dd');
	await expect(spent).toHaveText('10 gens');
	const beforeDraft = await page.evaluate(() => {
		const w = window as unknown as {
			__studio: { ui: { selected: string }; gens: any[] };
			__queue: { recs: Map<string, any>; emit: () => void };
		};
		const draft = w.__studio.gens.find(
			(g) => 'gen:' + g.draft.spec.id === w.__studio.ui.selected
		).draft;
		const snapshot = JSON.stringify(draft);
		w.__queue.recs.get('spent-second').usd = 0.08;
		w.__queue.emit();
		return snapshot;
	});
	await expect(spent).toHaveText('10 gens + $0.080');
	expect(
		await page.evaluate(() => {
			const w = window as unknown as { __studio: { ui: { selected: string }; gens: any[] } };
			return JSON.stringify(
				w.__studio.gens.find((g) => 'gen:' + g.draft.spec.id === w.__studio.ui.selected).draft
			);
		})
	).toBe(beforeDraft);
});

test('a draft can be worn while it loads: landed views show, pending ones say loading, and it is never saved', async ({
	page,
	context
}, info) => {
	// Wide enough for the East and North companions beside the selected facing, which never shrinks to make room.
	await page.setViewportSize({ width: 1920, height: 1080 });
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (r) => {
		requests.push(r.request().method());
		return r.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	type Studio = {
		REQUEST_TEXT: number;
		ui: { playing: boolean; anim: string; dir: string };
		doc: { id: string; items: Record<string, string | null>; drafts: Record<string, string> };
		store: { project: any; results: Record<string, unknown> };
		gens: any[];
		loadGens: () => Promise<void>;
	};
	await page.evaluate(async () => {
		const s = (window as unknown as { __studio: Studio }).__studio;
		await s.loadGens();
		s.ui.playing = false;
		s.ui.anim = 'walk';
		s.ui.dir = 'south';
		// a generating helm whose south walk landed; east (west mirrors it) and north are still on their way
		const p = s.store.project,
			hat = p.manifest.items.find((i: { id: string }) => i.id === 'hat_wizard'),
			keys = (dir: string) => Array.from({ length: 8 }, (_, i) => `walk/${dir}/${i}`);
		const item = {
			...structuredClone(hat),
			id: 'loading_helm',
			name: 'Loading helm',
			status: 'draft',
			materials: [],
			coverage: keys('south'),
			pending: [...keys('east'), ...keys('north')]
		};
		s.gens.push({
			draft: {
				rigId: s.doc.id,
				spec: {
					id: 'loading_helm',
					name: 'Loading helm',
					slot: 'head',
					prompt: 'a helm',
					key: 'green',
					anims: ['walk'],
					dirs: ['south', 'east', 'north']
				},
				calls: [],
				keySwitched: false,
				log: []
			},
			input: { name: 'Loading helm', slot: 'head', prompt: 'a helm' },
			phase: 'running',
			status: 'Adding the other moves',
			requestText: s.REQUEST_TEXT
		});
		s.store.results = {
			...s.store.results,
			loading_helm: {
				cells: [],
				qa: null,
				g1: new Map(),
				preview: {
					manifest: { ...p.manifest, items: [...p.manifest.items, item] },
					images: p.images
				}
			}
		};
	});
	// run a function against the dev-only studio state (serialized like page.evaluate's own functions)
	const studio = <T>(fn: (s: Studio, arg: string) => T, arg = '') =>
		page.evaluate(
			({ src, arg }) =>
				new Function('s', 'arg', `return (${src})(s, arg)`)(
					(window as unknown as { __studio: Studio }).__studio,
					arg
				),
			{ src: fn.toString(), arg }
		) as Promise<T>;
	const before = await studio((s) => ({ ...s.doc.items }));
	const tile = page.locator('.equipment-scroll').getByRole('button', { name: /^Loading helm, / });
	await tile.click();
	await expect(tile).toHaveAttribute('aria-pressed', 'true');
	expect(await studio((s) => ({ items: { ...s.doc.items }, drafts: { ...s.doc.drafts } }))).toEqual(
		{ items: before, drafts: { head: 'loading_helm' } }
	);
	const notes = page.locator('.stage-toast', { hasText: 'Loading helm loading' });
	const coverage = page.getByRole('button', { name: '1 equipped item needs frames', exact: true });
	await expect(page.locator('.world-stage')).toHaveAttribute('data-facing', 'south');
	await expect(page.locator('.world-stage')).toHaveAttribute('data-lineup', /north/);
	await expect(
		notes,
		'South is ready, but the visible companion facings are still loading'
	).toHaveText('Loading helm loading: East, North');
	await expect(coverage).toHaveCount(0);
	for (const dir of ['east', 'west', 'north']) {
		await studio((s, d) => {
			s.ui.dir = d;
		}, dir);
		await expect(page.locator('.stage-toast', { hasText: 'hidden' })).toHaveCount(0);
		await expect(coverage).toHaveCount(0);
	}
	await expect(page.locator('.gen')).toHaveCount(0);
	await tile.click();
	await expect(tile).toHaveAttribute('aria-pressed', 'false');
	await tile.click();
	// finished with gaps: those views are missing (hidden and said so), no longer loading; Discard takes the draft off
	await studio((s) => {
		s.gens.find((g) => g.draft.spec.id === 'loading_helm').phase = 'review';
	});
	// Beside a narrow stage Play, the move and its warning share a row however long the name, so none adds a row that
	// lifts the character.
	const renameWalk = (name = '') =>
		studio((s, name) => {
			const { manifest } = s.store.project;
			const animations = manifest.rig.animations.map((a: { id: string }) =>
				a.id === 'walk' ? { ...a, name: name || undefined } : a
			);
			s.store.project = {
				...s.store.project,
				manifest: { ...manifest, rig: { ...manifest.rig, animations } }
			};
		}, name);
	const longName = 'The character reacts to sudden impact by bracing their entire body';
	await renameWalk(longName);
	const fullSize = page.viewportSize()!;
	await page.setViewportSize({ width: 667, height: 320 });
	await expect(page.locator('.experience.compact-playback')).toBeVisible();
	await expect(coverage).toBeVisible();
	const top = async (control: Locator) => (await control.boundingBox())?.y;
	const move = page.locator('.playback-bar .clip-trigger');
	await expect(move).toContainText(longName);
	const play = page.locator('.playback-bar [data-trail="playback.play"]');
	await expect.poll(async () => (await top(play)) === (await top(move))).toBe(true);
	expect(await top(coverage)).toBe(await top(move));
	await renameWalk();
	await page.setViewportSize(fullSize);
	await expect(coverage).toBeInViewport();
	await coverage.click();
	await expect(page.locator('#preview-coverage')).toContainText('Loading helm');
	await coverage.click();
	await page.getByRole('button', { name: 'More options for Loading helm', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Review item…', exact: true }).click();
	await page.locator('.gen').getByRole('button', { name: 'Discard', exact: true }).click();
	await expect(tile).toHaveCount(0);
	await expect(coverage).toHaveCount(0);
	expect(
		await studio((s) => ({
			items: { ...s.doc.items },
			drafts: { ...s.doc.drafts },
			presets: JSON.stringify(s.store.project.manifest.presets)
		}))
	).toMatchObject({ items: before, drafts: {} });
	expect(await studio((s) => JSON.stringify(s.store.project.manifest))).not.toContain(
		'loading_helm'
	);
	expect(requests).toEqual([]);
});

/** Tab A holds a failed character create (which keeps the jobs there); tab B opens second and follows. */
async function busyFirstTab(
	page: Page,
	context: import('@playwright/test').BrowserContext,
	posts: string[]
) {
	await context.route('https://api.pixellab.ai/**', (r) => {
		if (r.request().method() === 'POST') posts.push(r.request().url());
		return r.abort();
	});
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/');
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const r = indexedDB.open('pixeldoll');
				r.onerror = () => reject(r.error);
				r.onsuccess = () => {
					const db = r.result,
						t = db.transaction('projects', 'readwrite');
					t.objectStore('projects').put(
						{
							id: 'studio-create:rig-failed-x',
							status: 'failed',
							error: 'Saved terminal failure',
							spec: {
								name: 'Failed',
								description: 'body',
								size: 48,
								directions: [{ id: 'south' }, { id: 'east' }, { id: 'north' }, { id: 'west' }],
								seed: 1,
								projectId: 'rig-failed-x'
							}
						},
						'studio-create:rig-failed-x'
					);
					t.oncomplete = () => {
						db.close();
						resolve();
					};
				};
			})
	);
	await reloadStudio(page);
	const second = await context.newPage();
	await openStudio(second, '/');
	await second.getByRole('button', { name: 'More options', exact: true }).click();
	await expect(second.locator('#experience-options')).toContainText('Tab · PixelDoll');
	await second.keyboard.press('Escape');
	await second.locator('.project-btn').click();
	await second
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const create = second.getByRole('region', { name: 'New character', exact: true });
	await create
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('a cheerful copper clockwork scout');
	await create.getByRole('button', { name: 'Create character', exact: true }).click();
	const activity = second.getByRole('dialog', { name: 'Activity', exact: true });
	const notice = activity.locator('.act-list > :first-child');
	await expect(notice.getByRole('heading', { name: 'Waiting for another tab' })).toBeVisible();
	await expect(notice).toContainText('Keep Activity open');
	await expect(notice.locator('strong').filter({ hasText: /^PixelDoll$/ })).toBeVisible();
	await expect(activity.getByText('Nothing generating.', { exact: true })).toHaveCount(0);
	await expect(activity.getByRole('button', { name: 'Cancel request', exact: true })).toBeVisible();
	return { second, activity };
}

test('a click waiting on a busy first tab continues as soon as that tab is idle, without closing it', async ({
	page,
	context
}) => {
	const posts: string[] = [];
	const { second, activity } = await busyFirstTab(page, context, posts);
	await second.waitForTimeout(1500); // several handoff requests: the failed create keeps the jobs in the first tab
	await expect(activity).toBeVisible();
	await expect(second.getByRole('dialog', { name: 'Connect PixelLab', exact: true })).toHaveCount(
		0
	);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page
		.locator('#experience-options')
		.getByRole('button', { name: /Activity/ })
		.click();
	await page
		.getByRole('dialog', { name: 'Activity', exact: true })
		.getByRole('button', { name: /Open New character.*Failed/ })
		.click();
	// The failed creation's Discard releases its jobs.
	await page
		.getByRole('region', { name: 'New character', exact: true })
		.getByRole('button', { name: 'Discard', exact: true })
		.click();
	await expect(page.getByRole('region', { name: 'New character', exact: true })).toBeHidden();
	await expect(second.getByRole('dialog', { name: 'Connect PixelLab', exact: true })).toBeVisible({
		timeout: 15000
	}); // no key: Connect
	expect(posts).toEqual([]);
});

for (const dismissal of ['Back', 'Cancel request'] as const) {
	test(`leaving Activity by ${dismissal} cancels a waiting click, so closing the busy tab later starts nothing`, async ({
		page,
		context
	}) => {
		const posts: string[] = [];
		const { second, activity } = await busyFirstTab(page, context, posts);
		if (dismissal === 'Back') await second.goBack();
		else await activity.getByRole('button', { name: dismissal, exact: true }).click();
		await expect(activity).toHaveCount(0);
		// Both routes step back to New character, where the click waited; the header's More reopens Activity.
		await expect(second.getByRole('region', { name: 'New character', exact: true })).toBeVisible();
		await second.getByRole('button', { name: 'More options', exact: true }).click();
		await second
			.locator('#experience-options')
			.getByRole('button', { name: /Activity/ })
			.click();
		await expect(activity).toBeVisible();
		await expect(activity.getByRole('heading', { name: 'Waiting for another tab' })).toHaveCount(0);
		await expect(activity.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
		await page.close(); // with Activity open again, as a user who only looks
		await expect(activity).not.toContainText('Running in another tab', { timeout: 15000 });
		await second.waitForTimeout(1000); // the takeover has resumed; nothing waits to run
		await expect(second.getByRole('dialog', { name: 'Connect PixelLab', exact: true })).toHaveCount(
			0
		);
		expect(posts).toEqual([]);
	});
}

test('a tab that is not running the generations still opens New item from an item’s menu', async ({
	page,
	context
}) => {
	await editableCopy(page);
	const second = await context.newPage();
	await openStudio(second, '/');
	await second.getByRole('button', { name: 'More options', exact: true }).click();
	await expect(second.locator('#experience-options')).toContainText('Tab · PixelDoll');
	await second.keyboard.press('Escape');
	await equipmentGroup(second, 'Head');
	await second.getByRole('button', { name: 'More options for Steel helmet', exact: true }).click();
	// Opening New item spends nothing, so only its Make button waits for this tab to take over the jobs.
	await itemMenu(second).getByRole('menuitem', { name: 'Create a variant…', exact: true }).click();
	await expect(creationPanel(second, 'New item')).toBeVisible();
	await expect(second.getByRole('dialog', { name: 'Activity', exact: true })).toHaveCount(0);
});

test('New item’s Import items menu opens Import or the drawing surface, and each returns to the form', async ({
	page
}) => {
	await editableCopy(page);
	await newItem(page, 'Head');
	const sheet = creationPanel(page, 'New item');
	const opener = page
		.locator('.experience-header')
		.getByRole('button', { name: 'Import items', exact: true });
	const prompt = sheet.getByRole('textbox', { name: 'Describe the item', exact: true });
	await prompt.fill('a straw hat');
	await opener.click();
	const itemMenu = page.getByRole('menu', { name: 'Import items', exact: true });
	await expect(itemMenu.getByRole('menuitem').or(itemMenu.getByRole('separator'))).toHaveText([
		'From file…',
		'From PixelLab…',
		'',
		'Draw…',
		'Extract from dressed image…'
	]);
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const items = page.getByRole('dialog', { name: 'Import items', exact: true });
	await expect(items.getByRole('heading', { name: 'Import items', exact: true })).toBeFocused();
	await items.getByRole('button', { name: 'Back to New item', exact: true }).click();
	await expect(opener).toBeFocused();
	await opener.click();
	await page.getByRole('menuitem', { name: 'Draw…', exact: true }).click();
	const drawing = page.getByRole('dialog', { name: 'Draw Straw hat', exact: true });
	await expect(drawing.getByRole('application')).toBeVisible();
	await drawing.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(sheet).toBeVisible();
	await expect(prompt).toHaveValue('a straw hat');
	await expect(opener).toBeFocused();
	await page.getByRole('button', { name: /^Back to / }).click();
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'New state…', exact: true }).click();
	await page.locator('.experience-header').getByRole('button', { name: 'Import states' }).click();
	const stateMenu = page.getByRole('menu', { name: 'Import states', exact: true });
	await expect(stateMenu.getByRole('menuitem').or(stateMenu.getByRole('separator'))).toHaveText([
		'From file…',
		'',
		'Draw…'
	]);
});

test('New item’s From PixelLab opens a finished object in the drawing surface, without sending the token to its images', async ({
	page,
	context
}) => {
	const OBJECT = '123e4567-e89b-12d3-a456-426614174000';
	const art = Buffer.from(
		await encodePngBytes({ w: 4, h: 4, data: new Uint8ClampedArray(64).fill(200) })
	);
	const requests: string[] = [];
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const request = route.request(),
			url = new URL(request.url());
		requests.push(`${request.method()} ${url.host}${url.pathname}`);
		if (url.host === 'cdn.pixellab.ai') {
			expect(request.headers().authorization).toBeUndefined();
			return route.fulfill({ body: art, contentType: 'image/png' });
		}
		if (url.pathname === '/v2/balance')
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 1 }
				}
			});
		if (url.pathname === '/v2/objects')
			return route.fulfill({
				json: {
					total: 2,
					objects: [
						{
							id: OBJECT,
							name: 'Iron pot',
							prompt: 'an iron pot',
							size: { width: 4, height: 4 },
							directions: 4,
							created_at: '2026-12-01T00:00:00Z',
							preview_url: 'https://cdn.pixellab.ai/objects/o/preview.png',
							status: 'completed'
						},
						{
							id: 'f0000000-0000-4000-8000-000000000000',
							name: 'Still drawing',
							prompt: 'a pot',
							size: { width: 4, height: 4 },
							directions: 1,
							created_at: '2026-12-01T00:00:00Z',
							status: 'processing'
						}
					]
				}
			});
		if (url.pathname === `/v2/objects/${OBJECT}`)
			return route.fulfill({
				json: {
					id: OBJECT,
					rotation_urls: Object.fromEntries(
						['south', 'east', 'north', 'west'].map((facing) => [
							facing,
							`https://cdn.pixellab.ai/objects/o/rotations/${facing}.png`
						])
					),
					storage_urls: {}
				}
			});
		return route.abort();
	});
	await page.addInitScript(() =>
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key')
	);
	await editableCopy(page);
	await newItem(page, 'Head');
	const sheet = creationPanel(page, 'New item');
	const openPicker = async () => {
		await page
			.locator('.experience-header')
			.getByRole('button', { name: 'Import items', exact: true })
			.click();
		await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	};
	await openPicker();
	const picker = page.getByRole('dialog', { name: 'Art from PixelLab', exact: true });
	// Browser Back closes the picker and leaves the creation screen as it was.
	await expect(picker.getByRole('radio', { name: 'Objects', exact: true })).toBeChecked();
	await page.goBack();
	await expect(picker).toHaveCount(0);
	await expect(sheet).toBeVisible();
	await openPicker();
	const pot = picker.getByRole('button', { name: 'Iron pot 4 directions · 4×4 px', exact: true });
	await expect(picker.getByRole('radio', { name: 'Objects', exact: true })).toBeChecked();
	// Only finished objects are offered.
	await expect(picker.getByRole('button', { name: /Still drawing/ })).toHaveCount(0);
	await pot.click();
	// It takes the object's name and opens ready to be moved into place.
	const drawing = page.getByRole('dialog', { name: 'Draw Iron pot', exact: true });
	await expect(drawing.getByRole('application')).toBeVisible();
	await expect(drawing.getByRole('button', { name: 'Move', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(picker).toHaveCount(0);
	expect(requests).toContain(`GET api.pixellab.ai/v2/objects/${OBJECT}`);
	// A picture per facing the character draws.
	expect(
		requests.some((request) => request.startsWith('GET cdn.pixellab.ai/objects/o/rotations/'))
	).toBe(true);
	// Closing without saving returns to New item, not to the picker.
	await drawing.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await drawing
		.getByRole('dialog', { name: 'Save changes before closing?' })
		.getByRole('button', { name: "Don't save", exact: true })
		.click();
	await expect(sheet).toBeVisible();
	await expect(picker).toHaveCount(0);
	// Saving closes both windows on the new item, worn.
	await openPicker();
	await pot.click();
	await drawing.getByRole('button', { name: 'Add Iron pot', exact: true }).click();
	await expect(drawing).toHaveCount(0);
	await expect(sheet).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Head: Iron pot', exact: true })).toBeVisible();
});

test('Changing a drawn move’s frame count is one Undo step that keeps the drawing', async ({
	page
}) => {
	await editableCopy(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await expect(creationPanel(page, 'New move')).toBeVisible();
	await page
		.locator('.experience-header')
		.getByRole('button', { name: 'Import moves', exact: true })
		.click();
	const moveMenu = page.getByRole('menu', { name: 'Import moves', exact: true });
	await expect(moveMenu.getByRole('menuitem').or(moveMenu.getByRole('separator'))).toHaveText([
		'From file…',
		'',
		'Draw…'
	]);
	await page.getByRole('menuitem', { name: 'Draw…', exact: true }).click();
	const drawing = page.getByRole('dialog', { name: /^Draw the move / });
	await expect(drawing.getByRole('application')).toBeVisible();
	const frames = drawing.getByRole('combobox', { name: 'Frames', exact: true });
	await expect(frames).toHaveValue('4');
	await frames.selectOption('2');
	await expect(frames).toHaveValue('2');
	await drawing
		.getByRole('button', { name: /^Undo\b/ })
		.first()
		.click();
	await expect(frames).toHaveValue('4');
	await drawing
		.getByRole('button', { name: /^Redo\b/ })
		.first()
		.click();
	await expect(frames).toHaveValue('2');
});

test('Create in a second tab takes the jobs from the idle first tab at once and preserves its draft', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (r) => {
		requests.push(r.request().method());
		return r.abort();
	});
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/');
	await expect(page.locator('.world-actors').first()).toBeVisible();
	const follower = await context.newPage();
	// Records whether Activity ever opened in this tab, however briefly.
	await follower.addInitScript(() => {
		new MutationObserver(() => {
			if (document.querySelector('dialog[open] .sheet-title')?.textContent === 'Activity')
				(window as unknown as { sawActivity: boolean }).sawActivity = true;
		}).observe(document, { childList: true, subtree: true, characterData: true });
	});
	await openStudio(follower, '/');
	await follower.getByRole('button', { name: 'More options', exact: true }).click();
	await expect(follower.locator('#experience-options')).toContainText('Tab · PixelDoll');
	await follower.keyboard.press('Escape');
	async function openCreate() {
		await follower.locator('.project-btn').click();
		await follower
			.locator('#project-menu')
			.getByRole('button', { name: 'New character', exact: true })
			.click();
		return follower.getByRole('region', { name: 'New character', exact: true });
	}
	let create = await openCreate();
	await create
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('a cheerful copper clockwork scout');
	await create.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
	await create.getByRole('button', { name: 'Create character', exact: true }).click();
	// The first tab runs nothing, so it hands the jobs over and the click continues here (no key: Connect) without
	// Activity ever opening. A busy first tab keeps them and the click waits in Activity (the tests above).
	const connect = follower.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	await expect(connect).toBeVisible({ timeout: 15000 });
	expect(await follower.evaluate(() => 'sawActivity' in window)).toBe(false);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await expect(page.locator('#experience-options')).toContainText('Tab · PixelDoll (2)');
	await page.keyboard.press('Escape');
	await connect.getByRole('button', { name: 'Close', exact: true }).click();
	// Closing Connect returns to New character; leaving and reopening it keeps the draft.
	await follower.getByRole('button', { name: /^Back to / }).click();
	await expect(create).toHaveCount(0);
	create = await openCreate();
	await expect(
		create.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('a cheerful copper clockwork scout');
	await expect(create.getByRole('radio', { name: 'Side-scroller 2', exact: true })).toBeChecked();
	expect(requests).toEqual([]);
});

test('mixed malformed draft calls cannot claim Clean when surviving frame checks pass', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (r) => {
		requests.push(r.request().method());
		return r.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const s = (
			window as unknown as {
				__studio: {
					ui: { playing: boolean; anim: string; selected: string };
					doc: { id: string };
					store: { project: any; results: Record<string, unknown> };
					gens: unknown[];
					loadGens: () => Promise<void>;
				};
			}
		).__studio;
		await s.loadGens();
		s.ui.playing = false;
		s.ui.anim = 'walk';
		const p = s.store.project,
			it = p.manifest.items.find((i: { slot: string }) => i.slot === 'head');
		const calls = ['south', 'east'].map((d) => ({
			kind: 'pose',
			cells: ['walk/' + d + '/0'],
			seed: 1,
			rerolls: 0,
			old: []
		}));
		s.gens.push({
			draft: {
				rigId: s.doc.id,
				spec: {
					id: it.id,
					name: 'Mixed malformed fixture',
					slot: it.slot,
					prompt: 'hat',
					key: 'magenta',
					anims: ['walk'],
					dirs: ['south', 'east']
				},
				calls,
				keySwitched: false,
				log: []
			},
			input: { name: 'Mixed malformed fixture', slot: it.slot, prompt: 'hat' },
			phase: 'review',
			status: 'Review'
		});
		// The valid call's cells pass; an excluded malformed call remains an independent G1 failure.
		s.store.results = {
			...s.store.results,
			[it.id]: {
				cells: [],
				qa: { qa: { status: 'pass' }, warnings: [], failCalls: new Map(), softCalls: new Set() },
				g1: new Map([[1, 'G1 0 outputs for 3 requested frames']]),
				preview: p
			}
		};
		s.ui.selected = 'gen:' + it.id;
	});
	await reviewSelectedDraft(page);
	const review = page.locator('.gen');
	await expect(review.locator('.badge.look')).toHaveText('Needs a look');
	await expect(review.getByRole('button', { name: 'Keep it', exact: true })).toBeDisabled();
	await expect(
		review.getByText('PixelLab returned an unexpected image', { exact: true })
	).toBeVisible();
	await expect(review.locator('.badge.clean')).toHaveCount(0);
	await expect(review.getByText('Every frame passed the checks.', { exact: true })).toHaveCount(0);
	await page.evaluate(() => {
		const s = (
			window as unknown as {
				__studio: { ui: { selected: string }; store: { results: Record<string, any> } };
			}
		).__studio;
		const id = s.ui.selected.slice(4),
			r = s.store.results[id];
		const count = r.preview.manifest.rig.animations.find(
			(a: { id: string }) => a.id === 'walk'
		).cells;
		const cells = ['south', 'east'].flatMap((dir) =>
			Array.from({ length: count }, (_, i) => ({ key: `walk/${dir}/${i}` }))
		);
		s.store.results = {
			...s.store.results,
			[id]: {
				...r,
				cells,
				g1: new Map([[1, 'D1 keyframe rest/east/0: 25 % gray smudges in a colorful design']])
			}
		};
	});
	await expect(review.locator('.badge.look')).toHaveText('Needs a look');
	await expect(review.getByText('The design has gray smudges', { exact: true })).toBeVisible();
	await expect(review.getByRole('button', { name: 'Keep it', exact: true })).toBeEnabled();
	for (const [warning, reason] of [
		[
			'G8 idle/west: hand positions are missing for 4 of 4 frames; set up the character’s pose rig and check this view',
			'Hand positions are unavailable; set up the pose rig and check this view (idle, west)'
		],
		[
			'G8 idle/west: grip side is unclear (0 right / 0 left frames); check that the item stays in the intended hand',
			'The grip side is unclear; check the intended hand (idle, west)'
		],
		[
			'G8 idle/west: item is more than 6 px from both hands in 4 of 4 frames; check its grip',
			'The grip could not be confirmed; inspect the item at the hand (idle, west)'
		]
	]) {
		await page.evaluate((warning) => {
			const s = (
				window as unknown as {
					__studio: { ui: { selected: string }; store: { results: Record<string, any> } };
				}
			).__studio;
			const id = s.ui.selected.slice(4),
				r = s.store.results[id];
			s.store.results = {
				...s.store.results,
				[id]: { ...r, g1: new Map(), qa: { ...r.qa, warnings: [warning] } }
			};
		}, warning);
		await expect(review.locator('.badge.look')).toHaveText('Needs a look');
		await expect(review.getByText(reason, { exact: true })).toBeVisible();
		await expect(review.getByText('The item switches hands', { exact: true })).toHaveCount(0);
		await expect(review.getByRole('button', { name: 'Keep it', exact: true })).toBeEnabled();
	}
	await page.evaluate(() => {
		const s = (
			window as unknown as {
				__studio: { ui: { selected: string }; store: { results: Record<string, any> } };
			}
		).__studio;
		const id = s.ui.selected.slice(4),
			r = s.store.results[id];
		s.store.results = {
			...s.store.results,
			[id]: { ...r, g1: new Map(), qa: { ...r.qa, warnings: [] } }
		};
	});
	await expect(review.locator('.badge.clean')).toHaveText('Clean');
	await expect(review.getByRole('button', { name: 'Keep it', exact: true })).toBeEnabled();
	await expect(review.getByText('Every frame passed the checks.', { exact: true })).toBeVisible();
	expect(requests).toEqual([]);
});

test('a stopped item draft keeps its available frames for free, and an unreadable paid review offers a free Try again', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (r) => {
		requests.push(r.request().method());
		return r.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	// The draft's calls: walk (its design move) and the first half of cross-punch finished, its second half failed at PixelLab.
	await page.evaluate(async () => {
		const path = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ path);
		const now = Date.now();
		for (const [id, state] of [
			['keep-available-walk', 'done'],
			['keep-available-punch-start', 'done'],
			['keep-available-punch-end', 'failed']
		])
			await db.put('jobs', id, {
				id,
				label: 'Available hat',
				method: 'POST',
				endpoint: '/edit-animation-v2',
				params: { seed: 1 },
				inputs: [],
				requestHash: id.length.toString(16).padStart(64, '0'),
				state,
				attempts: 1,
				nextAt: 0,
				createdAt: now,
				submittedAt: now,
				finishedAt: now,
				jobs: [],
				...(state === 'failed' ? { error: 'Offline fixture failure' } : {}),
				gens: state === 'done' ? 1 : 0,
				usd: 0
			});
	});
	await reloadStudio(page);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(/* @vite-ignore */ path);
		await s.loadGens();
		// The built-in demo is not stored, so the draft belongs to a saved copy of it.
		await s.copyDemo();
		s.ui.playing = false;
		s.ui.anim = 'cross-punch';
		const p = s.store.project,
			hat = p.manifest.items.find((i: { id: string }) => i.id === 'hat_wizard'),
			frames = hat.layers[0].cells,
			planned = (anim: string, dir: string) =>
				Array.from(
					{ length: p.manifest.rig.animations.find((a: { id: string }) => a.id === anim).cells },
					(_, i) => `${anim}/${dir}/${i}`
				);
		const cell = (key: string, call: number) => {
			const [anim, dir, i] = key.split('/'),
				// The demo hat has no cross-punch frames, so its walk frames stand in for them.
				layer = p.images.get(frames[anim]?.[dir]?.[+i] ?? frames.walk.south[+i]),
				mask = new Uint8Array(layer.w * layer.h);
			for (let px = 0; px < mask.length; px++) mask[px] = layer.data[px * 4 + 3] ? 1 : 0;
			return {
				key,
				call,
				base: layer,
				input: layer,
				out: layer,
				layer,
				mask,
				area: mask.reduce((n: number, v: number) => n + v, 0)
			};
		};
		const calls = [
			{
				cells: [...planned('walk', 'south'), ...planned('walk', 'east')],
				recId: 'keep-available-walk'
			},
			{ cells: planned('cross-punch', 'south').slice(0, 3), recId: 'keep-available-punch-start' },
			{ cells: planned('cross-punch', 'south').slice(3), recId: 'keep-available-punch-end' }
		].map((call) => ({ kind: 'pose', seed: 1, rerolls: 0, old: [], ...call }));
		const preview = {
			...structuredClone(hat),
			id: 'available_hat',
			name: 'Available hat',
			status: 'draft'
		};
		preview.layers[0].cells['cross-punch'] = {
			south: planned('cross-punch', 'south').map((_, i) => (i < 3 ? frames.walk.south[i] : null))
		};
		s.gens.push({
			draft: {
				rigId: s.doc.id,
				spec: {
					id: 'available_hat',
					name: 'Available hat',
					slot: 'head',
					prompt: 'a hat',
					key: 'magenta',
					anims: ['walk', 'cross-punch'],
					dirs: ['south', 'east'],
					// The demo's cross-punch has only a south view.
					clipDirs: { walk: ['south', 'east'], 'cross-punch': ['south'] }
				},
				calls,
				keySwitched: false,
				log: []
			},
			input: { name: 'Available hat', slot: 'head', prompt: 'a hat' },
			phase: 'review',
			status: 'Review',
			requestText: s.REQUEST_TEXT
		});
		s.store.results = {
			...s.store.results,
			available_hat: {
				cells: calls.slice(0, 2).flatMap((call, k) => call.cells.map((key) => cell(key, k))),
				qa: {
					qa: {
						status: 'pass',
						minKeyKept: 1,
						maxKeyOutside: 0,
						minAreaRatio: 1,
						maxAreaCV: 0,
						maxPaletteDist: 0,
						clipPx: 0,
						rerolls: 0,
						cells: {},
						clips: {}
					},
					warnings: [],
					failCalls: new Map(),
					softCalls: new Set()
				},
				g1: new Map(),
				preview: {
					manifest: { ...p.manifest, items: [...p.manifest.items, preview] },
					images: p.images
				}
			}
		};
		s.ui.selected = 'gen:available_hat';
	});
	await reviewSelectedDraft(page);
	const review = page.locator('.gen'),
		paid = review.getByRole('region', { name: 'Paid results', exact: true }),
		keepAvailable = paid.getByRole('button', { name: 'Keep available frames · Free', exact: true });
	// The free keep is offered beside the priced re-roll, and names the view it leaves missing.
	await expect(keepAvailable).toBeVisible();
	await expect(paid.getByRole('button', { name: /^Re-roll failed calls · ~\d/ })).toBeVisible();
	await expect(paid).toContainText(
		/Saves every frame that came back\. Missing: Cross.punch South \(3 of 6 frames\)\./i
	);
	await expect(review.getByRole('button', { name: 'Keep it', exact: true })).toBeDisabled();
	// An unreadable paid review hides its choices behind a free Try again, which recovers once the character reads again.
	const original = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(/* @vite-ignore */ statePath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ dbPath);
		const record = await db.get('projects', s.doc.id);
		await db.put('projects', s.doc.id, {
			...record,
			manifest: { ...record.manifest, format: -1 }
		});
		s.store.results = { ...s.store.results, available_hat: { ...s.store.results.available_hat } };
		return record;
	});
	await expect(
		review.getByText(
			'Your paid results could not be read, so the ways to reuse them are hidden. Nothing was lost.',
			{ exact: true }
		)
	).toBeVisible();
	await expect(paid).toHaveCount(0);
	const tryAgain = review.getByRole('button', { name: 'Try again', exact: true });
	await page.evaluate(async (record) => {
		const path = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ path);
		await db.put('projects', record.id, record);
	}, original);
	await tryAgain.click();
	await expect(keepAvailable).toBeVisible();
	await expect(tryAgain).toHaveCount(0);
	await keepAvailable.click();
	await expect(page.getByText('Available hat added', { exact: true })).toBeVisible();
	await expect(review).toHaveCount(0);
	const saved = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(/* @vite-ignore */ statePath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ dbPath);
		const item = (await db.get('projects', s.doc.id)).manifest.items.find(
			(i: { id: string }) => i.id === 'available_hat'
		);
		const views = (anim: string) =>
			Object.fromEntries(
				Object.entries(item.layers[0].cells[anim] ?? {}).map(([dir, cells]) => [
					dir,
					(cells as (string | null)[]).filter(Boolean).length
				])
			);
		return { status: item.qa.status, walk: views('walk'), punch: views('cross-punch') };
	});
	expect(saved).toEqual({
		status: 'accepted',
		walk: { south: 8, east: 8 },
		punch: { south: 3 }
	});
	// The saved item lists the view it still lacks among its missing frames.
	const details = await selectedItemDetails(page);
	await expect(details.locator('dl', { hasText: 'Missing frame IDs' })).toContainText(
		/Missing frame IDs.*cross-punch\/south/
	);
	expect(requests.filter((method) => method === 'POST')).toEqual([]);
});

test('a stopped character creation whose paid review cannot be read offers a free Try again that recovers it', async ({
	page,
	context
}, info) => {
	const api = new CharacterApi();
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request();
		const response = await api.handle(req.method(), req.url(), req.postDataJSON());
		await route.fulfill({
			status: response.status,
			headers: Object.fromEntries(response.headers),
			body: Buffer.from(await response.arrayBuffer())
		});
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const sheet = page.getByRole('region', { name: 'New character', exact: true });
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('A plain human');
	await sheet
		.getByRole('textbox', { name: 'Character name (optional)', exact: true })
		.fill('Recovery fixture');
	await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
	await page.evaluate(() => {
		const add = IDBObjectStore.prototype.add;
		IDBObjectStore.prototype.add = function (value, key) {
			if (this.name === 'projects' && value?.manifest?.name === 'Recovery fixture') {
				IDBObjectStore.prototype.add = add;
				throw new DOMException('Character save fixture failure', 'QuotaExceededError');
			}
			return add.call(this, value, key);
		};
	});
	await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
	await page
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('offline-fixture-not-a-real-key');
	await page
		.getByRole('dialog', { name: 'Connect PixelLab' })
		.getByRole('button', { name: 'Connect', exact: true })
		.click();
	const paid = sheet.getByRole('region', { name: 'Paid results', exact: true });
	const reuse = paid.getByRole('button', { name: /^Continue with paid results/ });
	await expect(reuse).toBeVisible({ timeout: 60_000 });
	await expect(reuse).toContainText('Free');
	const posts = () => api.calls.filter((call) => call.method === 'POST').length,
		posted = posts();
	expect(posted).toBe(1);
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	// The paid drawing's saved views go missing, so the review cannot be read.
	const removed = await page.evaluate(async () => {
		const path = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ path);
		const records = await db.all('jobs'),
			shas: string[] = records
				.filter((r: { endpoint: string }) => r.endpoint === '/create-character-v3')
				.flatMap((r: { jobs: { results?: { sha: string }[] }[] }) =>
					r.jobs.flatMap((job) => job.results ?? []).map((result) => result.sha)
				);
		const blobs: [string, Blob][] = [];
		for (const sha of shas) {
			const blob = await db.getBlob(sha);
			if (!blob) continue;
			blobs.push([sha, blob]);
			await db.del('blobs', sha);
		}
		(window as unknown as { removedViews: [string, Blob][] }).removedViews = blobs;
		return blobs.length;
	});
	expect(removed).toBeGreaterThan(0);
	const reopen = () =>
		page.evaluate(async () => {
			const path = '/src/studio/state.svelte.ts',
				s = await import(/* @vite-ignore */ path);
			s.reviewFailedCreate(s.creates.find((run: { error?: unknown }) => run.error).id);
		});
	await reopen();
	await expect(
		sheet.getByText(
			'Your paid results could not be read, so the ways to reuse them are hidden. Nothing was lost.',
			{ exact: true }
		)
	).toBeVisible();
	await expect(paid).toHaveCount(0);
	const tryAgain = sheet.getByRole('button', { name: 'Try again', exact: true });
	await expect(tryAgain).toBeVisible();
	// Once the views can be read again, the free Try again brings back every way on without a request.
	await page.evaluate(async () => {
		const path = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ path);
		for (const [sha, blob] of (window as unknown as { removedViews: [string, Blob][] })
			.removedViews)
			await db.put('blobs', sha, blob);
	});
	await tryAgain.click();
	await expect(reuse).toBeVisible();
	await expect(tryAgain).toHaveCount(0);
	await page.evaluate(async () => {
		const path = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ path);
		for (const [sha] of (window as unknown as { removedViews: [string, Blob][] }).removedViews)
			await db.del('blobs', sha);
	});
	await reuse.click();
	await expect(sheet).toContainText("A paid result is missing from this browser's storage.");
	expect(posts()).toBe(posted);
});

test('long item and outfit names leave wardrobe controls inside the desktop sidebar', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.setViewportSize({ width: 1280, height: 720 });
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	const name =
		'Polished copper clockwork adventurer ceremonial full helmet with a very long descriptive name';
	const accentedName = 'Calça Ắnh ÁÉÂÏ̈ with a long two-line embroidered pattern';
	await page.evaluate(
		({ name, accentedName }) => {
			const s = (
				window as unknown as { __studio: { ui: { playing: boolean }; store: { project: any } } }
			).__studio;
			s.ui.playing = false;
			const p = s.store.project;
			const [head, otherHead] = p.manifest.items.filter((i: { slot: string }) => i.slot === 'head');
			s.store.project = {
				...p,
				manifest: {
					...p.manifest,
					items: p.manifest.items.map((i: { id: string }) => {
						if (i.id === head.id) return { ...i, name };
						if (i.id === otherHead.id) return { ...i, name: accentedName };
						return i;
					}),
					presets: p.manifest.presets.map((v: object, n: number) => (n === 0 ? { ...v, name } : v))
				}
			};
		},
		{ name, accentedName }
	);
	const wear = page.locator('.equipment-scroll').getByRole('button', { name, exact: true });
	await expect(wear).toBeVisible();
	await expect(wear).toHaveAttribute('aria-pressed', 'true');
	const tileLayout = await wear.evaluate((tile) => {
		const empty = tile.closest('.slot-tiles')!.querySelector('.item-tile[data-variant="empty"]')!;
		const layout = (button: Element) => {
			const box = button.getBoundingClientRect(),
				label = button.querySelector('.bu-tile-label')!,
				text = label.getBoundingClientRect(),
				style = getComputedStyle(label),
				art = button.querySelector('.tile-art')!.getBoundingClientRect();
			return {
				lines: text.height / parseFloat(style.lineHeight),
				lineHeight: parseFloat(style.lineHeight),
				strokeWidth: style.getPropertyValue('-webkit-text-stroke-width'),
				strokeColor: style.getPropertyValue('-webkit-text-stroke-color'),
				paintOrder: style.paintOrder,
				tileColor: getComputedStyle(button).backgroundColor,
				clearance: text.top - art.bottom,
				height: box.height,
				artSize: [art.width, art.height],
				insets: [text.left - box.left, box.right - text.right, box.bottom - text.bottom]
			};
		};
		return { item: layout(tile), empty: layout(empty) };
	});
	expect(tileLayout.item.lines).toBe(2);
	expect(tileLayout.empty.lines).toBe(1);
	expect(tileLayout.item.lineHeight).toBe(12);
	expect(tileLayout.item.clearance).toBe(-10);
	expect(tileLayout.empty.clearance).toBe(2);
	expect(tileLayout.item.strokeWidth).toBe('3px');
	expect(tileLayout.item.strokeColor).toBe(tileLayout.item.tileColor);
	expect(tileLayout.item.paintOrder).toMatch(/^stroke\b/);
	expect(tileLayout.empty.strokeWidth).toBe('0px');
	expect(tileLayout.item.height).toBe(tileLayout.empty.height);
	expect(tileLayout.item.artSize).toEqual(tileLayout.empty.artSize);
	expect(tileLayout.item.insets).toEqual([5, 5, 5]);
	expect(tileLayout.empty.insets).toEqual(tileLayout.item.insets);
	const accented = page.locator('.equipment-scroll .item-tile').filter({ hasText: accentedName });
	await expect(accented.locator('.bu-tile-label')).toHaveCSS('line-height', '14.5px');
	await expect(accented).toHaveCSS('height', `${tileLayout.item.height}px`);
	const optionsIcon = wear.locator('xpath=..').locator('.tile-more svg');
	await expect(optionsIcon).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
	await expect(optionsIcon).toHaveCSS('border-radius', '0px');
	const label = wear.locator('.bu-tile-label');
	const checkPressOutline = async () => {
		await page.mouse.move(0, 0);
		const stroke = await label.evaluate((el) => getComputedStyle(el).webkitTextStrokeColor);
		await wear.hover();
		await expect(label).toHaveCSS('-webkit-text-stroke-color', stroke);
		await page.mouse.down();
		try {
			await expect(wear).toHaveCSS('background-image', /^linear-gradient/);
			await expect(label).not.toHaveCSS('-webkit-text-stroke-color', stroke);
		} finally {
			await page.mouse.move(0, 0);
			await page.mouse.up();
		}
		await expect(label).toHaveCSS('-webkit-text-stroke-color', stroke);
	};
	await checkPressOutline();
	const largerFont = await page.addStyleTag({ content: 'html { font-size: 30px !important; }' });
	await expect(wear.locator('.bu-tile-label')).toHaveCSS('font-size', '20px');
	await expect(wear.locator('.bu-tile-label')).toHaveCSS('height', '48px');
	await expect(accented.locator('.bu-tile-label')).toHaveCSS('height', '58px');
	await expect(wear).toHaveCSS('height', `${tileLayout.item.height + 12}px`);
	await largerFont.evaluate((style) => (style as HTMLStyleElement).remove());
	const dimensions = await page.locator('.equipment-rail').evaluate((side) => {
		const box = side.getBoundingClientRect();
		// The outer rail permits the documented 8px focus/swatch paint overflow.
		const overflows = [
			side,
			...side.querySelectorAll('.equipment-scroll, .slot-tiles, .item-tile, .tile-name')
		]
			// Tile labels truncate with a visible ellipsis by design; nothing else may overflow.
			.filter(
				(n) =>
					n.scrollWidth > n.clientWidth + (n === side ? 8 : 1) &&
					getComputedStyle(n).textOverflow !== 'ellipsis'
			)
			.map((n) => n.className);
		const controls = [...side.querySelectorAll('.item-tile, .tile-more')].map((n) => {
			const r = n.getBoundingClientRect();
			return { left: r.left, right: r.right, width: r.width };
		});
		return { left: box.left, right: box.right, overflows, controls };
	});
	expect(dimensions.overflows).toEqual([]);
	for (const c of dimensions.controls) {
		expect(c.left).toBeGreaterThanOrEqual(dimensions.left);
		expect(c.right).toBeLessThanOrEqual(dimensions.right);
		expect(c.width).toBeGreaterThanOrEqual(24);
	}
	await page
		.locator('.equipment-scroll')
		.getByRole('button', { name: 'Empty head', exact: true })
		.click();
	await expect(wear).toHaveAttribute('aria-pressed', 'false');
	await checkPressOutline();
	await equipmentMode(page, 'Outfits');
	const saved = page.locator('.outfits .row').filter({ hasText: name });
	await expect(saved).toBeVisible();
	const outfitDimensions = await page.locator('.equipment-rail').evaluate((el) => ({
		width: el.clientWidth,
		scroll: el.scrollWidth,
		rows: [...el.querySelectorAll('.outfits .row')].map((row) => ({
			width: row.clientWidth,
			scroll: row.scrollWidth
		}))
	}));
	expect(outfitDimensions.scroll).toBeLessThanOrEqual(outfitDimensions.width + 8);
	for (const row of outfitDimensions.rows) expect(row.scroll).toBeLessThanOrEqual(row.width + 1);
});

test('interrupted character specifications retain their own estimates', async ({
	page,
	context
}, info) => {
	const calls: string[] = [];
	await context.route('https://api.pixellab.ai/**', (r) => {
		calls.push(r.request().method());
		return r.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const path = '/src/studio/formDrafts.ts',
			{ formDrafts } = await import(path);
		const configPath = '/src/studio/characterConfig.ts',
			{ newCharacterDraft, setPreset } = await import(configPath);
		// Form drafts are memory-only. A valid current form must not change a persisted older request.
		formDrafts.character = newCharacterDraft();
		setPreset(formDrafts.character, 'unique');
		const pathToState = '/src/studio/state.svelte.ts';
		const s = (await import(pathToState)) as typeof import('../../src/studio/state.svelte.ts');
		// A stored interrupted run keeps its own direction plan and size; the new form's defaults must not alter its pricing.
		const spec = {
			description: 'Interrupted run',
			name: 'Interrupted run',
			seed: 123,
			size: 48,
			directions: (['south', 'east', 'north', 'west'] as const).map((id) => ({ id }))
		};
		s.creates.push({
			id: 'rig-cost-fixture',
			spec,
			error: 'Stored interruption',
			running: false,
			projectId: '',
			progress: null,
			views: []
		});
		s.reviewFailedCreate('rig-cost-fixture');
	});
	const create = page.getByRole('region', { name: 'New character', exact: true });
	const generateAgain = create.getByRole('button', { name: 'Generate again', exact: true });
	// Creation is priced by the saved draw size. Facing selection and later joint checks do not affect that quote.
	await expect(generateAgain).toContainText('~2 gens');
	await expect(generateAgain).toHaveAccessibleDescription('Estimated 2 gens');
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
		s.creates[0].spec.directions = (
			[
				'south',
				'south-east',
				'east',
				'north-east',
				'north',
				'north-west',
				'west',
				'south-west'
			] as const
		).map((id) => ({ id }));
	});
	await expect(generateAgain).toContainText('~2 gens');
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
		s.creates[0].spec.size = 128; // the stored run, not the 64 px form draft, sets the price
	});
	await expect(generateAgain).toContainText('~3 gens');
	await generateAgain.click();
	const connect = page
		.getByRole('dialog', { name: 'Connect PixelLab', exact: true })
		.getByRole('button', { name: 'Connect', exact: true });
	await expect(connect).toContainText('~3 gens');
	await expect(connect).toHaveAccessibleDescription(/Interrupted run.*Estimated 3 gens/);
	expect(calls).toEqual([]);
});

test('character retry preserves the direction plan and allocates a fresh publication identity', async ({
	page,
	context
}, info) => {
	const unexpected: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		if (
			route.request().method() === 'GET' &&
			new URL(route.request().url()).pathname.endsWith('/balance')
		)
			await route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { type: 'usd', usd: 0 }
				}
			});
		else {
			unexpected.push(route.request().method());
			await route.abort();
		}
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
		await s.loadGens();
		const put = IDBObjectStore.prototype.put;
		(window as unknown as { originalCreatePut: IDBObjectStore['put'] }).originalCreatePut = put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (key === 'studio-create:prior-attempt-identity')
				throw new Error('Synthetic draft persistence stopped before any paid request');
			return put.call(this, value, key);
		};
		const spec = {
			projectId: 'prior-attempt-identity',
			activityScope: 'paid:prior-attempt',
			description: 'Retry body',
			name: 'Retry fixture',
			size: 48,
			directions: (['south', 'east', 'north', 'west'] as const).map((id) => ({ id })),
			seed: 0
		};
		s.creates.push({
			id: 'prior-attempt-identity',
			spec,
			error: 'Prior interrupted attempt',
			running: false,
			projectId: '',
			progress: null,
			views: []
		});
		s.reviewFailedCreate('prior-attempt-identity');
	});
	try {
		await page
			.getByRole('region', { name: 'New character', exact: true })
			.getByRole('button', { name: /^Generate again/ })
			.click();
		const connect = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
		await connect
			.getByLabel('Paste your Secret API key', { exact: true })
			.fill('synthetic-retry-test-key');
		await connect.getByRole('button', { name: 'Connect', exact: true }).click();
		await expect(page.getByRole('region', { name: 'New character', exact: true })).toBeVisible();
		await expect(page.getByRole('region', { name: 'New character', exact: true })).toContainText(
			'Synthetic draft persistence stopped before any paid request'
		);
		const retry = await page.evaluate(async () => {
			const path = '/src/studio/state.svelte.ts';
			const s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
			const { spec } = s.creates[0];
			return {
				projectId: spec.projectId,
				activityScope: spec.activityScope,
				seed: spec.seed,
				directions: spec.directions
			};
		});
		expect(retry.projectId).toBeTruthy();
		expect(retry.projectId).not.toBe('prior-attempt-identity');
		expect(retry.seed).not.toBe(0);
		expect(retry.activityScope).toMatch(new RegExp(`^create:${retry.seed}:`));
		expect(retry.directions).toEqual([
			{ id: 'south' },
			{ id: 'east' },
			{ id: 'north' },
			{ id: 'west' }
		]);
		expect(unexpected).toEqual([]);
	} finally {
		await page.evaluate(() => {
			const w = window as unknown as { originalCreatePut: IDBObjectStore['put'] };
			IDBObjectStore.prototype.put = w.originalCreatePut;
		});
	}
});

test('Activity distinguishes unknown progress and credits while item guidance keeps the tab open', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request();
		if (request.method() === 'GET' && new URL(request.url()).pathname.endsWith('/balance')) {
			await route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 0, total: 100 },
					credits: { type: 'usd', usd: 0 }
				}
			});
		} else {
			if (request.method() === 'POST') posts.push(new URL(request.url()).pathname);
			await route.abort();
		}
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const w = window as unknown as {
			__studio: {
				ui: { selected: string };
				doc: { id: string };
				store: { project: any };
				gens: any[];
				loadGens: () => Promise<void>;
			};
			__queue: {
				disconnect: () => void;
				key: string;
				paused: string | null;
				recs: Map<string, any>;
				emit: () => void;
			};
		};
		const s = w.__studio,
			q = w.__queue;
		await s.loadGens();
		// Render deferred/synchronous states without letting the queue send or poll anything.
		q.disconnect();
		q.recs.clear();
		q.key = 'synthetic-key';
		q.paused = null;
		const common = {
			method: 'POST',
			params: {},
			inputs: [],
			state: 'submitting',
			createdAt: Date.now(),
			submittedAt: Date.now() - 125000,
			nextAt: 0,
			attempts: 1,
			gens: 0,
			usd: 0
		};
		q.recs.set('sync-estimate', {
			...common,
			id: 'sync-estimate',
			label: 'Finding joints fixture',
			endpoint: '/estimate-skeleton',
			requestHash: 'sync-estimate',
			jobs: []
		});
		q.recs.set('awaiting-id', {
			...common,
			id: 'awaiting-id',
			label: 'Submitting fixture',
			endpoint: '/edit-animation-v2',
			requestHash: 'awaiting-id',
			jobs: []
		});
		q.recs.set('known-progress', {
			...common,
			id: 'known-progress',
			label: 'Reported progress fixture',
			endpoint: '/edit-animation-v2',
			requestHash: 'known-progress',
			state: 'running',
			jobs: [
				{
					id: 'known-job',
					status: 'running',
					done: false,
					progress: 0.37,
					queuePosition: 4,
					results: []
				}
			]
		});
		q.emit();
		const it = s.store.project.manifest.items.find((i: { slot: string }) => i.slot === 'head');
		s.gens.push({
			draft: {
				rigId: s.doc.id,
				spec: {
					id: it.id,
					name: 'Waiting fixture',
					slot: it.slot,
					prompt: 'hat',
					key: 'magenta',
					anims: ['walk'],
					dirs: ['south', 'east', 'north']
				},
				calls: [],
				keySwitched: false,
				log: []
			},
			input: { name: 'Waiting fixture', slot: it.slot, prompt: 'hat' },
			phase: 'running',
			status: 'Starting'
		});
		s.ui.selected = 'gen:' + it.id;
	});
	await expect(page).toHaveTitle('PixelDoll [1]');
	await expect(page.locator('.gen')).toHaveCount(0);
	await page.getByRole('button', { name: 'More options for Waiting fixture', exact: true }).click();
	const menu = page.locator('#item-menu');
	await expect(menu).toContainText(/Keep this tab open|Waiting for your PixelLab key/);
	await expect(menu).not.toContainText('picks up where it left off');
	await menu.getByRole('menuitem', { name: 'Activity…', exact: true }).click();
	const activity = page.getByRole('dialog', { name: 'Activity', exact: true });
	await expect(activity.locator('#activity-submitting-stop')).toHaveText(
		'Stop may wait for PixelLab. Requests already sent may still finish and charge.'
	);
	await expect(activity.locator('#activity-submitting-stop')).toBeVisible();
	for (const label of ['Finding joints fixture', 'Submitting fixture']) {
		const row = activity
			.locator('.act-group li')
			.filter({ has: page.getByText(label, { exact: true }) });
		await expect(row.locator('.act-main .small')).toHaveText('Waiting for PixelLab');
		await expect(row.locator('.bu-ring[data-spin]')).toBeVisible();
		await expect(row.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
		await expect(row.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled();
		await expect(row.getByRole('button', { name: 'Stop', exact: true })).toHaveAttribute(
			'aria-describedby',
			'activity-submitting-stop'
		);
		await expect(
			row.getByRole('button', { name: 'Stop', exact: true })
		).toHaveAccessibleDescription(
			'Stop may wait for PixelLab. Requests already sent may still finish and charge.'
		);
		await expect(row.locator('.act-meta')).toContainText(/\d+:\d{2}/);
	}
	const known = activity
		.locator('.act-group li')
		.filter({ has: page.getByText('Reported progress fixture', { exact: true }) });
	await expect(known.locator('.act-main .small')).toHaveText('37% · #4 in line');
	await expect(known.locator('.bu-ring:not([data-spin])')).toBeVisible();
	await expect(known.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled();
	await page.evaluate(() => {
		const q = (window as unknown as { __queue: { paused: string | null; emit: () => void } })
			.__queue;
		q.paused = 'credits';
		q.emit();
	});
	await expect(activity).toContainText(
		'PixelLab credits are insufficient. Jobs wait until credits are available.'
	);
	await expect(activity).not.toContainText('Out of generations');
	await expect(activity.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
	await page.evaluate(() => {
		const q = (window as unknown as { __queue: { paused: string | null; emit: () => void } })
			.__queue;
		q.paused = 'offline';
		q.emit();
	});
	await expect(activity).toContainText(
		'You’re offline. Queued work waits; submitted jobs may finish. Reconnect to resume known jobs.'
	);
	await activity.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'More options for Waiting fixture', exact: true }).click();
	await expect(menu).toContainText(/Paused while you are offline|Waiting for your PixelLab key/);
	expect(posts).toEqual([]);
});

test('generation tiles keep fixed geometry across progress and terminal states', async ({
	page
}, info) => {
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await standingItemCharacter(page);
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			state = await import(statePath),
			queuePath = '/src/lib/pixellab/queue.ts',
			{ queue } = await import(queuePath),
			projectPath = '/src/lib/store/project.ts',
			project = await import(projectPath),
			routePath = '/src/studio/itemRoute.ts',
			{ itemRoute } = await import(routePath);
		queue.disconnect();
		const base = state.store.project.manifest.items.find(
			(item: { slot: string }) => item.slot === 'body'
		);
		state.store.project = {
			...state.store.project,
			manifest: {
				...state.store.project.manifest,
				items: [
					...state.store.project.manifest.items,
					...Array.from({ length: 4 }, (_, index) => ({
						...base,
						id: 'layout-hair-' + index,
						slot: 'hair',
						name: 'Saved hair ' + index
					}))
				]
			}
		};
		const input = {
				name: 'PonytailWithAnExtremelyLongUnbrokenRibbonTitle',
				slot: 'hair',
				prompt: 'a ponytail'
			},
			draft = await itemRoute.draft(await project.loadProject(state.doc.id), input, []);
		draft.calls[0].recId = 'geometry-fixture';
		state.gens.push({
			draft,
			input,
			phase: 'running',
			status: 'Designing',
			requestText: state.REQUEST_TEXT
		});
		queue.key = 'synthetic-layout-key';
		queue.recs.set('geometry-fixture', {
			id: 'geometry-fixture',
			state: 'running',
			submittedAt: Date.now(),
			jobs: [{ id: 'remote', progress: 0, results: [] }],
			label: 'Ponytail',
			params: {},
			inputs: [],
			createdAt: Date.now(),
			method: 'POST',
			endpoint: '/edit-animation-v2',
			gens: 0,
			usd: 0,
			attempts: 1
		});
		queue.emit();
	});
	const tile = page.locator('[data-tile^="gen:"]');
	for (const theme of ['dark', 'light']) {
		for (const [width, height] of [
			[320, 568],
			[844, 390],
			[1440, 900]
		]) {
			await page.setViewportSize({ width, height });
			await equipmentGroup(page, 'Hair');
			for (const variant of [
				'zero',
				'progress',
				'complete',
				'queued',
				'paused',
				'overrun',
				'failed',
				'review',
				'canceled',
				'save'
			]) {
				await page.evaluate(
					async ({ variant, theme }) => {
						const statePath = '/src/studio/state.svelte.ts',
							state = await import(statePath),
							queuePath = '/src/lib/pixellab/queue.ts',
							{ queue } = await import(queuePath),
							generation = state.gens[0],
							rec = queue.recs.get('geometry-fixture')!;
						state.ui.theme = theme;
						state.applyTheme();
						generation.phase =
							variant === 'review'
								? 'review'
								: ['failed', 'canceled', 'save'].includes(variant)
									? 'failed'
									: 'running';
						generation.canceled = variant === 'canceled' || variant === 'save';
						generation.cancelSaveFailed = variant === 'save';
						generation.error = variant === 'failed' ? 'Synthetic failure' : undefined;
						queue.paused = variant === 'paused' ? 'offline' : null;
						rec.state =
							variant === 'queued' ? 'queued' : variant === 'complete' ? 'done' : 'running';
						rec.submittedAt =
							variant === 'queued'
								? undefined
								: Date.now() - (variant === 'overrun' ? 3_600_000 : 0);
						rec.jobs[0].progress = variant === 'zero' ? 0 : variant === 'complete' ? 1 : 0.16;
						queue.emit();
					},
					{ variant, theme }
				);
				const expectedStatus: Record<string, string | RegExp> = {
					zero: /~[1-9]min left/,
					progress: /~[1-9]min left/,
					complete: 'Checking frames',
					queued: 'Queued',
					paused: 'Paused',
					overrun: 'Taking longer',
					failed: 'Failed',
					review: 'Review',
					canceled: 'Canceled',
					save: 'Save cancellation'
				};
				await expect(tile.locator('.generation-time')).toHaveText(expectedStatus[variant]);
				await expect(tile.locator('.generation-ring')).toHaveCount(
					['failed', 'review', 'canceled', 'save'].includes(variant) ? 0 : 1
				);
				await expect(tile.locator('.generation-percent')).toHaveCount(
					['failed', 'review', 'canceled', 'save'].includes(variant) ? 0 : 1
				);
				await expect(page.locator('[data-tile^="layout-hair-"]')).toHaveCount(4);
				await expectGenerationTileGeometry(
					tile,
					!['failed', 'review', 'canceled', 'save'].includes(variant)
				);
			}
		}
	}
});

test('item tile cancellation confirms cost, retries failed saves and stays canceled after reload', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 },
					credits: { type: 'usd', usd: 0 }
				}
			});
		if (request.method() !== 'GET') requests.push(request.method() + ' ' + path);
		if (request.method() === 'POST')
			return route.fulfill({ status: 202, json: { background_job_id: 'cancel-item-fixture' } });
		if (path === '/v2/background-jobs/cancel-item-fixture')
			return route.fulfill({
				json: { id: 'cancel-item-fixture', status: 'processing', last_response: { progress: 0.42 } }
			});
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-cancel-item-key');
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await standingItemCharacter(page);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.startItem({ name: 'Ponytail', slot: 'hair', prompt: 'a ponytail' });
	});
	await equipmentGroup(page, 'Hair');
	const tile = page.locator('[data-tile^="gen:"]');
	await expect(page.getByRole('progressbar', { name: /progress/ })).toHaveAttribute(
		'aria-valuenow',
		'42'
	);
	await expect(tile).toContainText(/~[1-9]min left/);
	await expect(tile).toContainText('Ponytail');
	await expect(page.locator('.gen')).toHaveCount(0);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		state.gens[0].input.name = 'Ponytail with a long ribbon';
	});
	for (const theme of ['dark', 'light']) {
		await page.evaluate(async (theme) => {
			const path = '/src/studio/state.svelte.ts',
				state = await import(path);
			state.ui.theme = theme;
			state.applyTheme();
		}, theme);
		for (const [width, height] of [
			[320, 568],
			[844, 390],
			[1440, 900]
		]) {
			await page.setViewportSize({ width, height });
			await equipmentGroup(page, 'Hair');
			await tile.scrollIntoViewIfNeeded();
			await expectGenerationTileGeometry(tile);
			await page.screenshot({
				path: info.outputPath('generation-' + theme + '-' + width + '.png')
			});
		}
	}
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		state.gens[0].input.name = 'Ponytail';
	});
	await tile.focus();
	await page.keyboard.press('Shift+F10');
	const menu = page.locator('#item-menu');
	await menu.getByRole('menuitem', { name: 'Cancel generation…', exact: true }).click();
	const cancelAlert = page.getByRole('alertdialog', { name: 'Cancel Ponytail?' });
	await expect(menu).not.toBeVisible();
	await expect(cancelAlert.getByRole('button', { name: 'Keep', exact: true })).toBeFocused();
	await expect(cancelAlert).toContainText('Generations already used are not refunded');
	await page.keyboard.press('Escape');
	await expect(cancelAlert).toHaveCount(0);
	const more = page.getByRole('button', { name: 'More options for Ponytail', exact: true });
	await expect(more).toBeFocused();
	await more.click();
	await menu.getByRole('menuitem', { name: 'Cancel generation…', exact: true }).click();
	await cancelAlert.getByRole('button', { name: 'Keep', exact: true }).click();
	await expect(cancelAlert).toHaveCount(0);
	await expect(tile).toContainText('42%');
	await more.click();
	await menu.getByRole('menuitem', { name: 'Cancel generation…', exact: true }).click();
	await page.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		(window as unknown as { restoreItemPut: () => void }).restoreItemPut = () =>
			(IDBObjectStore.prototype.put = put);
		IDBObjectStore.prototype.put = function (value, key) {
			if (key === 'studio-drafts') throw new Error('Synthetic cancellation save failure');
			return put.call(this, value, key);
		};
	});
	await cancelAlert.getByRole('button', { name: 'Cancel item', exact: true }).click();
	// A failed save stays in the alert; after closing it, the menu offers to save the cancellation again.
	await expect(cancelAlert.getByRole('alert')).toContainText('Synthetic cancellation save failure');
	await cancelAlert.getByRole('button', { name: 'Keep', exact: true }).click();
	await expect(more).toBeFocused();
	await more.click();
	await expect(
		menu.getByRole('menuitem', { name: 'Save cancellation', exact: true })
	).toBeVisible();
	await page.evaluate(() => (window as unknown as { restoreItemPut: () => void }).restoreItemPut());
	await menu.getByRole('menuitem', { name: 'Save cancellation', exact: true }).click();
	await expect(menu).not.toBeVisible();
	await expect(more).toBeFocused();
	await reloadStudio(page);
	await equipmentGroup(page, 'Hair');
	await expect(page.locator('[data-tile^="gen:"]')).toHaveAttribute(
		'aria-label',
		'Ponytail, Canceled'
	);
	await page.getByRole('button', { name: 'More options for Ponytail', exact: true }).click();
	await menu.getByRole('menuitem', { name: 'Review item…', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Item review', exact: true })).toBeVisible();
	await page.locator('.gen').getByRole('button', { name: 'Discard', exact: true }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(
		await page.evaluate(async () => {
			const path = '/src/studio/state.svelte.ts';
			return (await import(path)).ui.sheet;
		})
	).toBeNull();
	expect(requests).toEqual(['POST /v2/edit-image-pro-flash']);
});

test('cancel during the initial item save never starts a paid runner', async ({ page }, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await standingItemCharacter(page);
	const result = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		const put = IDBObjectStore.prototype.put;
		let cancellation: Promise<boolean> | undefined,
			first = true;
		IDBObjectStore.prototype.put = function (value, key) {
			const request = put.call(this, value, key);
			if (key === 'studio-drafts' && first) {
				first = false;
				cancellation = state.cancelGen(state.gens[0]);
			}
			return request;
		};
		try {
			await state.startItem({ name: 'Early cancellation', slot: 'hair', prompt: 'short hair' });
			await cancellation;
			return {
				phase: state.gens[0].phase,
				canceled: state.gens[0].canceled,
				calls: state.gens[0].draft.calls.map((call: { recId?: string }) => call.recId)
			};
		} finally {
			IDBObjectStore.prototype.put = put;
		}
	});
	expect(result).toMatchObject({ phase: 'failed', canceled: true });
	expect(result.calls.every((id: string | undefined) => id === undefined)).toBe(true);
});

test('an accepted item failure shows the reported charge and saved job without a paid retry', async ({
	page,
	context
}, info) => {
	await page.addInitScript(() => localStorage.setItem('pixeldoll.developerMode', '1'));
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (request.method() === 'POST') posts.push(path);
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 },
					credits: { type: 'usd', usd: 0 }
				}
			});
		if (path === '/v2/edit-image-pro-flash')
			return route.fulfill({ status: 202, json: { background_job_id: 'offline-dress-failure' } });
		if (path === '/v2/background-jobs/offline-dress-failure')
			return route.fulfill({
				json: {
					id: 'offline-dress-failure',
					status: 'failed',
					usage: { type: 'usd', usd: 0 },
					// Code 5000 also marks load failures: only PixelLab's policy wording is a refusal (issue 25).
					last_response: {
						code: 5000,
						error: 'Generation failed due to heavy load. Please try again in a moment.'
					}
				}
			});
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-dress-failure-key');
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await standingItemCharacter(page);
	const id = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.startItem({ name: 'Trouser fixture', slot: 'legs', prompt: 'tactical pants' });
		return state.gens[0].draft.spec.id;
	});
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const path = '/src/lib/store/db.ts',
					db = await import(path);
				return (await db.get('projects', 'studio-drafts'))?.gens[0]?.phase;
			})
		)
		.toBe('failed');
	// The failure toast names its way on: an explicit button opens the item review.
	const failureToast = page.locator('.bu-toast-region');
	await expect(failureToast).toContainText('Trouser fixture could not finish.');
	await failureToast.getByRole('button', { name: 'Review item', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Item review', exact: true })).toBeVisible();
	await reloadStudio(page);
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openGenerationReview(id);
	}, id);
	const review = page.locator('.gen');
	await expect(review).toContainText('PixelLab accepted the request but could not finish it.');
	await expect(review).not.toContainText('safety filter');
	await expect(review).toContainText('PixelLab reported no charge for this attempt.');
	await expect(review).toContainText('Generate again starts a new paid attempt.');
	// Its report leaves the request out until the person ticks what to share; the preview and the link then carry it.
	await review.getByRole('button', { name: /^Report this problem/ }).click();
	const report = page.getByRole('dialog', { name: 'Report this problem', exact: true });
	const preview = report.locator('pre');
	await expect(preview).not.toContainText('tactical pants');
	await expect(preview).not.toContainText('heavy load');
	const shared = report.getByRole('group', { name: 'Add private details', exact: true });
	await expect(shared.getByRole('checkbox')).toHaveCount(4);
	for (const box of await shared.getByRole('checkbox').all()) await expect(box).not.toBeChecked();
	await shared.getByRole('checkbox', { name: 'Prompt sent to PixelLab', exact: true }).check();
	await shared.getByRole('checkbox', { name: 'Full error text', exact: true }).check();
	await expect(preview).toContainText('Added by the reporter:');
	await expect(preview).toContainText('tactical pants');
	await expect(preview).toContainText('Generation failed due to heavy load.');
	await expect(preview).not.toContainText('synthetic-dress-failure-key');
	const link = await report.getByRole('link', { name: 'Open on GitHub' }).getAttribute('href');
	expect(new URL(link!).searchParams.get('details')).toBe(
		(await preview.textContent())!.split('Technical details\n')[1]
	);
	// Images cannot travel in the link: ticking them shows what to attach and saves them as files.
	const images = shared.getByRole('checkbox', { name: /images? sent to PixelLab$/ });
	await images.check();
	await expect(
		report.getByRole('list', { name: 'Images to attach' }).getByRole('img')
	).not.toHaveCount(0);
	const download = page.waitForEvent('download');
	await report.getByRole('button', { name: /^Save \d+ images?$/ }).click();
	expect((await download).suggestedFilename()).toMatch(
		/^pixeldoll-report-images?(-1)?\.(png|zip)$/
	);
	await report.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(report).toHaveCount(0);
	await page
		.getByRole('dialog', { name: 'Item review', exact: true })
		.locator('.sheet-head')
		.getByRole('button', { name: 'Inspect API calls', exact: true })
		.click();
	const savedCall = page.locator('[aria-label="API calls"]:popover-open .peek-call');
	await savedCall.locator(':scope > summary').click();
	await expect(
		savedCall.getByText(
			'Job offline-dress-failure failed: Generation failed due to heavy load. Please try again in a moment. (PixelLab code 5000)',
			{
				exact: true
			}
		)
	).toBeVisible();
	await page.keyboard.press('Escape');
	await review.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Item review', exact: true })).toBeHidden();
	expect(posts).toEqual(['/v2/edit-image-pro-flash']);
});

test('new item progress, previews and completion survive reload without submitting completed jobs again', async ({
	page,
	context
}, info) => {
	let completed = false;
	const posts: string[] = [],
		errors: string[] = [];
	let image: { type: string; base64: string } | undefined;
	page.on('pageerror', (error) => errors.push(error.message));
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 },
					credits: { type: 'usd', usd: 0 }
				}
			});
		if (request.method() === 'POST') {
			posts.push(path);
			if (path === '/v2/edit-image-pro-flash') {
				image = request.postDataJSON().image;
				return route.fulfill({ status: 202, json: { background_job_id: 'offline-item-progress' } });
			}
		}
		if (path === '/v2/background-jobs/offline-item-progress')
			return route.fulfill({
				json: {
					id: 'offline-item-progress',
					status: completed ? 'completed' : 'processing',
					created_at: '',
					usage: { type: 'generations', generations: 5 },
					last_response: completed ? { images: [image] } : { progress: 0.5 }
				}
			});
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-item-progress-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await standingItemCharacter(page);
	const id = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id);
		if (rec.manifest.slots.some((slot: { id: string }) => slot.id === 'legs'))
			throw new Error('Expected Legs to be absent from the saved character');
		await s.startItem({ name: 'Progress fixture', slot: 'legs', prompt: 'tactical pants' });
		return s.gens[0].draft.spec.id;
	});
	await equipmentGroup(page, 'Legs');
	await expect(page.locator('.gen')).toHaveCount(0);
	const progress = page.getByRole('progressbar', {
		name: 'Progress fixture progress',
		exact: true
	});
	await expect(progress).toHaveAttribute('aria-valuenow', '50');
	const saved = () =>
		page.evaluate(async () => {
			const p = '/src/lib/store/db.ts',
				db = await import(p);
			return (await db.get('projects', 'studio-drafts')).gens[0];
		});
	const pending = await saved();
	expect(pending.draft.calls).toHaveLength(1);
	expect(pending.draft.calls[0].recId).toBeTruthy();
	await reloadStudio(page);
	await expect.poll(saved).toMatchObject({
		phase: 'running',
		draft: { calls: [{ recId: pending.draft.calls[0].recId }] }
	});
	completed = true;
	// The queue polls a running job every POLL_MS (5 s, src/lib/pixellab/queue.ts), so completion lands about one interval
	// later (measured 4.9-5.0 s): CI's default 5 s expect timeout failed this whenever the poll or extraction ran late.
	await expect.poll(saved, { timeout: 15_000 }).toMatchObject({ phase: 'review' });
	await page.evaluate(async (id) => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		await s.openGenerationReview(id);
	}, id);
	const gen = page.locator('.gen');
	await expect(gen).toContainText('Needs a look'); // Returning the unchanged mannequin deliberately fails item QA.
	await expect(gen.getByRole('progressbar')).toHaveCount(0);
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const p = '/src/studio/state.svelte.ts',
					s = await import(p);
				return !!s.store.results[id]?.preview;
			}, id)
		)
		.toBe(true);
	const slotOrder = await page.evaluate(async (id) => {
		const statePath = '/src/studio/state.svelte.ts',
			state = await import(statePath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		state.wearDraft(id);
		const ids = (slots: { id: string }[]) => slots.map((slot) => slot.id);
		return {
			stage: ids(state.view.project.manifest.slots),
			preview: ids(state.store.results[id].preview.manifest.slots),
			saved: ids((await db.get('projects', state.doc.id)).manifest.slots)
		};
	}, id);
	expect(slotOrder.saved).not.toContain('legs');
	const expectedOrder = [...slotOrder.saved];
	const torso = expectedOrder.indexOf('torso_inner');
	expect(torso).toBeGreaterThanOrEqual(0);
	expectedOrder.splice(torso, 0, 'legs');
	expect(slotOrder.preview).toEqual(expectedOrder);
	expect(slotOrder.stage).toEqual(slotOrder.preview);
	// Reproduce an older stuck draft whose runner never persisted its job reference.
	await page.evaluate(async () => {
		const p = '/src/lib/store/db.ts',
			db = await import(p);
		const record = await db.get('projects', 'studio-drafts'),
			g = record.gens[0];
		g.phase = 'running';
		g.status = 'Starting';
		delete g.draft.calls[0].recId;
		await db.put('projects', 'studio-drafts', record);
	});
	await reloadStudio(page);
	await expect.poll(saved).toMatchObject({
		phase: 'review',
		draft: { calls: [{ recId: pending.draft.calls[0].recId }] }
	});
	expect(posts).toEqual(['/v2/edit-image-pro-flash']);
	expect(errors).toEqual([]);
});

test('reload restores failed create, move and setup for review without paid submissions', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const r = route.request();
		if (r.method() === 'GET' && new URL(r.url()).pathname.endsWith('/balance'))
			await route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { type: 'usd', usd: 1 }
				}
			});
		else {
			if (r.method() === 'POST') posts.push(new URL(r.url()).pathname);
			await route.abort();
		}
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-failed-flow-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const s = (window as unknown as { __studio: { doc: { id: string }; store: { project: any } } })
			.__studio;
		const path = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ path);
		const common = {
			status: 'failed',
			error: 'Saved terminal failure; inspect Activity',
			progress: { step: 'animate', done: 4, total: 69, recIds: [] }
		};
		await db.put('projects', 'studio-create:rig-failed-browser-fixture', {
			...common,
			id: 'studio-create:rig-failed-browser-fixture',
			spec: {
				name: 'Failed character',
				description: 'body',
				size: 48,
				directions: [{ id: 'south' }, { id: 'east' }, { id: 'north' }, { id: 'west' }],
				seed: 1,
				projectId: 'rig-failed-browser-fixture'
			}
		});
		await db.put('projects', 'studio-move', {
			...common,
			id: 'studio-move',
			projectId: s.doc.id,
			spec: { id: 'cast', action: 'cast', frames: 8, items: [], seed: 1 }
		});
		await db.put('projects', 'studio-setup', {
			...common,
			id: 'studio-setup',
			spec: {
				projectId: s.doc.id,
				baseHash: s.store.project.manifest.rig.baseHash,
				restAnim: 'idle',
				looks: 'body',
				seed: 1
			}
		});
	});
	await reloadStudio(page);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const path = '/src/studio/state.svelte.ts',
					s = await import(/* @vite-ignore */ path);
				return [s.creates[0]?.error, s.moving.error, s.settingUp.error];
			})
		)
		.toEqual(Array(3).fill('Saved terminal failure; inspect Activity'));
	for (const [sheet, name] of [
		['create', 'New character'],
		['move', 'New move'],
		['setup', 'Set up character']
	] as const) {
		await page.evaluate(async (sheet) => {
			const path = '/src/studio/state.svelte.ts';
			const s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
			if (sheet === 'create') s.reviewFailedCreate('rig-failed-browser-fixture');
			else s.ui.sheet = sheet;
		}, sheet);
		// New character is a creation screen rather than a dialog.
		const dialog = page.getByRole(sheet === 'create' ? 'region' : 'dialog', { name, exact: true });
		await expect(dialog).toContainText('Saved terminal failure; inspect Activity');
		await expect(dialog.locator('.steps-list .bu-ring')).toHaveCount(0);
		await page.keyboard.press('Escape');
	}
	const damaged = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			state = await import(/* @vite-ignore */ statePath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ dbPath);
		const projectId = await state.copyDemo();
		const project = await db.get('projects', projectId);
		project.manifest.rig.rest = { south: { image: `sha256:${'f'.repeat(64)}` } };
		await db.put('projects', projectId, project);
		const setup = await db.get('projects', 'studio-setup');
		await db.put('projects', 'studio-setup', { ...setup, spec: { ...setup.spec, projectId } });
		return projectId as string;
	});
	await reloadStudio(page);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const state = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
		state.ui.sheet = 'activity';
	});
	const activity = page.getByRole('dialog', { name: 'Activity', exact: true });
	await activity.getByRole('button', { name: /Open Character setup/ }).click();
	await activity.getByRole('button', { name: 'Dismiss setup', exact: true }).click();
	await expect(activity.getByText(/Character setup ·/)).toHaveCount(0);
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const path = '/src/lib/store/db.ts',
					db = await import(/* @vite-ignore */ path);
				return [!!(await db.get('projects', id)), !!(await db.get('projects', 'studio-setup'))];
			}, damaged)
		)
		.toEqual([true, false]);
	await page.evaluate(async () => {
		const path = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ path);
		const record = await db.get('projects', 'studio-move');
		await db.put('projects', 'studio-move', {
			...record,
			error: 'The review could not be saved. Use saved frames to recover it without another charge.'
		});
		localStorage.setItem('pixeldoll.locale', 'fr');
	});
	await page.reload();
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(() => {
		(window as unknown as { __studio: { ui: { sheet: string } } }).__studio.ui.sheet = 'move';
	});
	await expect(page.getByRole('dialog')).toContainText(
		'La vérification n’a pas pu être enregistrée. Utilisez les images enregistrées pour la récupérer sans frais supplémentaires.'
	);
	expect(posts).toEqual([]);
});

test('moves waiting behind another character’s failed move point to it', async ({
	page,
	context
}, info) => {
	// Free reads only: the balance, and the linked character once the New move form needs its catalog.
	const reads: string[] = [];
	await context.route('https://api.pixellab.ai/**', (route) => {
		const path = new URL(route.request().url()).pathname;
		expect(route.request().method()).toBe('GET');
		expect(['/v2/balance', '/v2/characters/offline-repair-fixture']).toContain(path);
		reads.push(path);
		if (path !== '/v2/balance') return route.fulfill({ json: templateFixtureDetail });
		return route.fulfill({
			json: {
				subscription: { type: 'generations', status: 'trial', generations: 0, total: 40 },
				credits: { type: 'usd', usd: 2 }
			}
		});
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(/* @vite-ignore */ path),
			dbPath = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ dbPath);
		const failed = s.doc.id,
			rec = await db.get('projects', failed),
			waiting = 'rig-waiting-fixture';
		rec.manifest.name = 'Failed mover';
		await db.put('projects', failed, rec);
		await db.put('projects', waiting, {
			...rec,
			id: waiting,
			manifest: { ...rec.manifest, name: 'Waiting mover' }
		});
		await s.openProject(waiting);
		await db.put('projects', 'studio-move', {
			id: 'studio-move',
			projectId: failed,
			spec: { id: 'cast', action: 'cast', frames: 8, items: [], seed: 1 },
			status: 'failed',
			error: 'Cast stopped',
			requestText: s.REQUEST_TEXT,
			queued: [
				{ projectId: waiting, spec: { id: 'jump', action: 'jump', frames: 8, items: [], seed: 1 } }
			]
		});
	});
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: /^Jump Waiting for the failed move/ }).click();
	const sheet = page.getByRole('dialog', { name: 'New move', exact: true });
	await expect(sheet).toContainText(
		'Cast failed on Failed mover. New moves wait until you retry or discard it there, so its paid results stay recoverable. Open it for the options.'
	);
	await sheet.getByRole('button', { name: 'Open Failed mover', exact: true }).click();
	await expect(page.locator('.project-btn')).toContainText('Failed mover');
	// A paid retry discloses its estimate on the button itself, not only when saved frames exist.
	// The failed move's footer: Discard, New move, then the paid retry last.
	const cancel = sheet.getByRole('button', { name: 'Discard', exact: true });
	const startNew = sheet.getByRole('button', { name: 'New move…', exact: true });
	const retry = sheet.getByRole('button', { name: /^Generate again · ~[1-9]\d* gens$/ });
	await expect(retry).not.toHaveAccessibleDescription(/PixelLab may use USD credits/);
	await page.evaluate(async () => {
		const appPath = '/src/lib/app.svelte.ts';
		const { setKey } = await import(/* @vite-ignore */ appPath);
		await setKey('offline-trial-with-credits', false);
	});
	await expect(retry).toHaveAccessibleDescription(/PixelLab may use USD credits/);
	for (const viewport of [page.viewportSize()!, { width: 320, height: 568 }]) {
		await page.setViewportSize(viewport);
		await expect(retry).toBeVisible();
		const cancelBox = (await cancel.boundingBox())!;
		const startNewBox = (await startNew.boundingBox())!;
		const retryBox = (await retry.boundingBox())!;
		const center = (box: { y: number; height: number }) => box.y + box.height / 2;
		expect(cancelBox.x + cancelBox.width).toBeLessThanOrEqual(startNewBox.x);
		expect(startNewBox.x + startNewBox.width).toBeLessThanOrEqual(retryBox.x);
		expect(retryBox.x + retryBox.width).toBeLessThanOrEqual(viewport.width);
		expect(Math.abs(center(cancelBox) - center(startNewBox))).toBeLessThan(1);
		expect(Math.abs(center(cancelBox) - center(retryBox))).toBeLessThan(1);
	}
	// The failed move and its retry read nothing but the balance.
	expect(reads.filter((path) => path !== '/v2/balance')).toEqual([]);
	// New move's own notice opens the failed move too, not only the character that holds it.
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const s = await import(/* @vite-ignore */ path);
		s.ui.sheet = null;
		await s.openProject('rig-waiting-fixture');
	});
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await creationPanel(page, 'New move')
		.getByRole('button', { name: 'Open Failed mover', exact: true })
		.click();
	await expect(page.locator('.project-btn')).toContainText('Failed mover');
	await expect(retry).toBeVisible();
	await startNew.click();
	await expect(
		creationPanel(page, 'New move').getByRole('combobox', { name: 'Action', exact: true })
	).toBeVisible();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByRole('dialog', { name: 'Connect PixelLab' })).toHaveCount(0);
	await expect.poll(() => reads).toContain('/v2/characters/offline-repair-fixture');
});

test('the priced rig setup preflight names a move it will skip for an empty frame', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	let usd = 2;
	let releaseBalance!: () => void;
	const balanceReady = new Promise<void>((resolve) => (releaseBalance = resolve));
	await context.route('https://api.pixellab.ai/**', async (route) => {
		if (route.request().url() === 'https://api.pixellab.ai/v2/balance') {
			await balanceReady;
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'trial', generations: 0, total: 40 },
					credits: { type: 'usd', usd }
				}
			});
		}
		if (route.request().method() === 'POST') posts.push(new URL(route.request().url()).pathname);
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(/* @vite-ignore */ statePath),
			projectPath = '/src/lib/store/project.ts',
			project = await import(/* @vite-ignore */ projectPath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(/* @vite-ignore */ dbPath),
			pngPath = '/src/lib/image/png.ts',
			png = await import(/* @vite-ignore */ pngPath),
			rawPath = '/src/lib/image/pngraw.ts',
			raw = await import(/* @vite-ignore */ rawPath);
		const id = await s.copyDemo(),
			{ rec, project: loaded } = await project.loadProject(id),
			m = rec.manifest,
			cells = m.items.find((i: { id: string }) => i.id === m.rig.baseItem).layers[0].cells,
			frame = loaded.images.get(cells['cross-punch'].south[2]);
		// Setup needs all four cardinal views drawn; the demo mirrors west, so draw it as a copy of east.
		for (const direction of m.rig.directions) delete direction.mirrorOf;
		for (const clip of Object.values(cells) as Record<string, string[]>[])
			if (clip.east) clip.west = [...clip.east];
		m.items = m.items.filter((i: { id: string }) => i.id === m.rig.baseItem);
		// A fully transparent frame mid-move: setup skips that move rather than refusing or spending on it.
		const empty = await db.putBlob(await raw.encodePngBytes(png.makeImg(frame.w, frame.h)));
		cells['cross-punch'].south[2] = `sha256:${empty}`;
		await db.put('projects', id, rec);
		await s.openProject(id);
	});
	await page.locator('.project-btn').click();
	await page.getByRole('menuitem', { name: 'Set up character…', exact: true }).click();
	const setup = page.getByRole('dialog', { name: 'Set up character', exact: true });
	await setup.locator('summary', { hasText: 'Details' }).click();
	await expect(setup).toContainText(/Joint checks before registration · \d+/);
	await expect(
		setup.getByText(
			'Cross punch will be skipped: each has an empty frame, so nothing is spent on it. Fix those frames or make the moves again to animate items on them.',
			{ exact: true }
		)
	).toBeVisible();
	const funding = /PixelLab may use USD credits/;
	const start = setup.locator('[data-trail="setup.start"]');
	const connect = (key: string) =>
		page.evaluate(async (key) => {
			const appPath = '/src/lib/app.svelte.ts';
			const { setKey } = await import(/* @vite-ignore */ appPath);
			await setKey(key, false);
		}, key);
	await expect(setup.getByText(funding)).toHaveCount(0);
	const pending = connect('offline-trial-with-credits');
	try {
		await expect(start).toHaveAccessibleDescription(funding);
	} finally {
		releaseBalance();
		await pending;
	}
	await expect(setup.getByText(funding)).toBeVisible();
	await expect(start).toHaveAccessibleDescription(funding);
	usd = 0;
	await connect('offline-trial-without-credits');
	await expect(setup.getByText(funding)).toHaveCount(0);
	expect(posts).toEqual([]);
});

test('accepted held-item review reasons survive actual reload without claiming a hand switch', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (r) => {
		requests.push(r.request().method());
		return r.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	const name = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		const dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		await s.copyDemo();
		const rec = await db.get('projects', s.doc.id),
			item = rec.manifest.items.find((it: { slot: string }) => it.slot === 'main_hand');
		const part = {
			minKeyKept: 1,
			maxKeyOutside: 0,
			minAreaRatio: 1,
			maxAreaCV: 0,
			maxPaletteDist: 0,
			clipPx: 0,
			status: 'accepted'
		};
		item.qa = {
			...part,
			motionReviewClips: 1,
			rerolls: 0,
			cells: {},
			handedness: 'ok',
			grip: { R: 4, L: 0, amb: 4, none: 4 },
			clips: {
				'idle/west': { ...part, hand: '?', grip: { R: 0, L: 0, amb: 4, none: 0 } },
				'idle/north': { ...part, grip: { R: 0, L: 0, amb: 0, none: 0 } },
				'idle/east': { ...part, hand: '?', grip: { R: 0, L: 0, amb: 0, none: 4 } },
				'idle/south': { ...part, hand: 'r', grip: { R: 4, L: 0, amb: 0, none: 0 } }
			}
		};
		await db.put('projects', s.doc.id, rec);
		return item.name;
	});
	await reloadStudio(page);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await pickItem(page, name);
	const pane = await selectedItemDetails(page);
	await expect(pane.locator('.window-status')).toHaveText('Accepted');
	// The review reasons sit in the Quality section, one intentional step from the summary.
	await openItemSection(pane, 'Quality');
	await expect(pane.getByRole('heading', { name: 'Findings across this item' })).toBeVisible();
	await expect(
		pane.getByText('The grip side is unclear; check the intended hand (idle, west)', {
			exact: true
		})
	).toBeVisible();
	await expect(
		pane.getByText('Handedness could not be confirmed; inspect the intended hand (idle, north)', {
			exact: true
		})
	).toBeVisible();
	await expect(
		pane.getByText('The grip could not be confirmed; inspect the item at the hand', { exact: true })
	).toBeVisible();
	await expect(
		pane.getByText("Check the item's size and angle as it moves", { exact: true })
	).toBeVisible();
	await expect(pane.getByText('The item switches hands', { exact: true })).toHaveCount(0);
	await expect(pane.getByText(/Hand positions are unavailable/)).toHaveCount(0);
	expect(requests).toEqual([]);
});

test('Export discloses saved item and body review flags without blocking analysis downloads', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (r) => {
		requests.push(r.request().method());
		return r.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	const names = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		await s.copyDemo();
		const rec = await db.get('projects', s.doc.id),
			items = rec.manifest.items.filter((it: { slot: string }) => it.slot !== 'body').slice(0, 4);
		const qa = {
			minKeyKept: 1,
			maxKeyOutside: 0,
			minAreaRatio: 1,
			maxAreaCV: 0,
			maxPaletteDist: 0,
			clipPx: 0,
			rerolls: 0,
			cells: {},
			clips: {}
		};
		items[0].qa = { ...qa, status: 'fail' };
		items[1].qa = { ...qa, status: 'warn' };
		items[2].qa = { ...qa, status: 'accepted' };
		items[2].designWarnings = ['D1 keyframe rest/west/0: gray smudges'];
		items[3].qa = { ...qa, status: 'pass' };
		items[3].designWarnings = ['D1 keyframe rest/south/0: gray smudges'];
		items[3].baseHash = 'sha256:' + 'f'.repeat(64);
		rec.rigQa = {
			clips: {
				'walk/east': { fails: ['arms 2.77 px off the requested pose'] },
				'walk/west': { fails: ['arms 2.10 px off the requested pose'] },
				'idle/south': { fails: [] },
				'removed/south': { fails: ['historical removed clip'] },
				'cross-punch/west': { fails: ['historical unavailable view'] }
			}
		};
		await db.put('projects', s.doc.id, rec);
		return items.map((it: { name: string }) => it.name);
	});
	await reloadStudio(page);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	if (await page.locator('dialog.item-detail[open]').count())
		await page.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Export', exact: true });
	await expect(sheet.getByText(/Some artwork needs a check/)).toBeVisible();
	await sheet.getByText('Export notes', { exact: true }).click();
	const itemNotice = sheet.getByText(/^Check this artwork before using it:/);
	for (const name of names) await expect(itemNotice).toContainText(name);
	const bodyNotice = sheet.getByText(/^Check body frames:/);
	await expect(bodyNotice).toContainText('Walk facing east, Walk facing west');
	await expect(bodyNotice).not.toContainText('Removed');
	await expect(bodyNotice).not.toContainText('Cross punch');
	await sheet.getByRole('radio', { name: /PNG \+ JSON/ }).click();
	const download = sheet.getByRole('button', { name: /^Download ZIP/ });
	await expect(download).toBeEnabled();
	const file = page.waitForEvent('download');
	await download.click();
	expect((await file).suggestedFilename()).toMatch(/generic\.pixeldoll\.zip$/);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id);
		for (const it of rec.manifest.items) {
			if (it.qa) it.qa.status = 'pass';
			delete it.designWarnings;
			it.baseHash = rec.manifest.rig.baseHash;
		}
		rec.rigQa = { clips: { 'walk/east': { fails: [] } } };
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
	});
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await expect(sheet.getByRole('button', { name: /^Download ZIP/ })).toBeEnabled();
	await expect(sheet.getByText(/^Check this artwork before using it:/)).toHaveCount(0);
	await expect(sheet.getByText(/^Check body frames:/)).toHaveCount(0);
	expect(requests).toEqual([]);
});

async function targetedRepairFixture(page: Page, keepMirrors = false) {
	await page.locator('.world-actors').first().waitFor();
	return page.evaluate(async (keepMirrors) => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const posesPath = '/src/lib/rig/poses.ts',
			poses = await import(posesPath);
		await s.copyDemo();
		const rec = await db.get('projects', s.doc.id),
			m = rec.manifest,
			base = m.items.find((it: { id: string }) => it.id === m.rig.baseItem);
		if (!keepMirrors)
			m.rig.directions = m.rig.directions.map((d: { id: string }) => ({ id: d.id }));
		for (const it of m.items) {
			for (const layer of it.layers)
				for (const dirs of Object.values(layer.cells ?? {}) as any[])
					if (dirs.east && !dirs.west) dirs.west = [...dirs.east];
			it.coverage?.push(
				...it.coverage
					.filter((key: string) => key.split('/')[1] === 'east')
					.map((key: string) => key.replace('/east/', '/west/'))
			);
		}
		const points = poses.LABELS.map((label: string, i: number) => ({
			label,
			x: 0.3 + i * 0.01,
			y: 0.2 + i * 0.025
		}));
		m.rig.rest = {};
		for (const dir of m.rig.directions.map((d: { id: string }) => d.id)) {
			m.rig.rest[dir] = { image: base.layers[0].cells.walk[dir][0], keypoints: points };
			for (const a of m.rig.animations)
				if (base.layers[0].cells[a.id]?.[dir]?.length) {
					a.sources ??= {};
					a.sources[dir] = {
						route: 'skeleton-v3',
						keypoints: Array.from({ length: a.cells }, () => points)
					};
				}
		}
		// Imported characters always include a standing clip. Keep this fixture valid for standing-first item creation.
		base.layers[0].cells.default = Object.fromEntries(
			Object.entries(m.rig.rest).map(([dir, rest]) => [dir, [(rest as { image: string }).image]])
		);
		m.rig.animations = m.rig.animations.filter((a: { id: string }) => a.id !== 'default');
		m.rig.animations.unshift({
			id: 'default',
			cells: 1,
			loop: true,
			frames: [{ cell: 0, ms: 100 }],
			sources: Object.fromEntries(
				Object.entries(m.rig.rest).map(([dir, rest]) => [
					dir,
					{
						route: 'import',
						reference: (rest as { image: string }).image,
						keypoints: [(rest as { keypoints: unknown }).keypoints],
						motion: 'imported-rest',
						provenance: []
					}
				])
			)
		});
		const sword = m.items.find((it: { slot: string }) => it.slot === 'main_hand');
		sword.route = 'skeleton-pose';
		sword.key = 'green';
		sword.dressed = Object.fromEntries(
			Object.entries(m.rig.rest).map(([d, r]) => [d, (r as { image: string }).image])
		);
		rec.character = { id: 'offline-repair-fixture', looks: 'Stored offline fixture' };
		rec.rigQa = {
			clips: {
				'walk/east': { fails: ['arms off pose'] },
				'walk/west': { fails: ['arms off pose'] }
			}
		};
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
		return { itemId: sword.id, itemName: sword.name };
	}, keepMirrors);
}

test('failed anchored moves offer cache-only recovery without an API key or a new request', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		if (route.request().method() === 'POST') posts.push(route.request().url());
		await route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const { itemId } = await targetedRepairFixture(page);
	await page.evaluate(async (itemId) => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts',
			runPath = '/src/lib/items/run.ts';
		const s = await import(statePath),
			db = await import(dbPath),
			run = await import(runPath);
		const rec = await db.get('projects', s.doc.id),
			item = rec.manifest.items.find((it: { id: string }) => it.id === itemId);
		item.route = 'ea2-anchor';
		item.standing = 'default';
		for (const layer of item.layers) delete layer.cells.walk;
		item.coverage = [];
		await db.put('projects', s.doc.id, rec);
		await db.put('projects', 'studio-move', {
			id: 'studio-move',
			projectId: s.doc.id,
			status: 'failed',
			error: run.ITEM_MOVE_SAVE_CONFLICT,
			// recovery routes on the stored code, never on the English text
			message: { key: 'itemRoute.errors.itemMoveSaveConflict' },
			requestText: s.REQUEST_TEXT,
			progress: { step: 'items', done: 0, total: 1, recIds: [] },
			spec: {
				id: 'walk',
				items: [itemId],
				dirs: ['east'],
				frames: 8,
				seed: 90,
				itemsOnly: true,
				itemMethod: 'anchor'
			}
		});
	}, itemId);
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await page
		.getByRole('button', { name: 'Walk · Steel longsword · East Failed: tap for details' })
		.click();
	const sheet = page.getByRole('dialog', { name: 'Adding items to Walk', exact: true });
	await expect(sheet.getByRole('button', { name: /^Generate again/ })).toContainText('~10 gens');
	await sheet.getByRole('button', { name: 'Use saved frames', exact: true }).click();
	await expect(sheet).toContainText(
		'Completed frames matching the current body and equipment are unavailable. No generation was requested.'
	);
	await expect(page.getByRole('dialog', { name: 'Connect PixelLab' })).toHaveCount(0);
	expect(posts).toEqual([]);
});

/** Offline skeleton-v3 moves: each render echoes its first frame once per requested pose, and every joint check finds the
 *  fixture's standing joints. `holdUntilOthers` answers that direction's render only after the other renders completed. */
async function skeletonMoveApi(
	page: Page,
	context: BrowserContext,
	options: {
		/** The render of this direction is refused (never charged), so that view stops. */
		refuse?: string;
		/** Every frame of this direction comes back without joints. */
		jointless?: string;
		/** Every frame of this direction comes back in a color off the character's palette (a numbers-only body check). */
		recolor?: string;
	} = {}
) {
	const posts: string[] = [],
		jobs = new Map<string, { images: string[] }>(),
		finished = new Set<string>();
	let checked = 0;
	// A marker color nothing in the demo uses tells a jointless direction's frames apart at the joint check.
	const MARK = [3, 251, 7];
	const labels = await page.evaluate(async () => {
		const path = '/src/lib/rig/poses.ts';
		return (await import(path)).LABELS as string[];
	});
	const keypoints = labels.map((label, i) => ({ label, x: 0.3 + i * 0.01, y: 0.2 + i * 0.025 }));
	const marked = async (base64: string) => {
		const im = await decodePngBytes(Buffer.from(base64, 'base64'));
		for (let p = 0; p < im.w * im.h; p++)
			if (
				im.data[p * 4 + 3] &&
				im.data[p * 4] === MARK[0] &&
				im.data[p * 4 + 1] === MARK[1] &&
				im.data[p * 4 + 2] === MARK[2]
			)
				return true;
		return false;
	};
	const mark = async (base64: string, color = MARK) => {
		const im = await decodePngBytes(Buffer.from(base64, 'base64'));
		for (let p = 0; p < im.w * im.h; p++)
			if (im.data[p * 4 + 3]) im.data.set([...color, 255], p * 4);
		return Buffer.from(await encodePngBytes(im)).toString('base64');
	};
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (request.method() === 'GET' && path.endsWith('/balance'))
			return route.fulfill({
				json: {
					// Tier 3 runs every view's render at once, so a held view never blocks the others.
					subscription: {
						type: 'generations',
						status: 'active',
						plan: 'Tier 3',
						generations: 100,
						total: 100
					},
					credits: { type: 'usd', usd: 1 }
				}
			});
		if (request.method() === 'GET' && path.includes('/characters/'))
			return route.fulfill({ status: 404, json: { detail: 'Not available on this account' } });
		if (request.method() === 'POST') {
			const body = request.postDataJSON() as {
				direction?: string;
				keypoints?: unknown[];
				frame_count?: number;
				first_frame?: { base64: string };
				image?: { base64: string };
			};
			posts.push(path);
			if (path.endsWith('/estimate-skeleton')) checked++;
			if (path.endsWith('/estimate-skeleton'))
				return route.fulfill({
					json: {
						keypoints: body.image && (await marked(body.image.base64)) ? [] : keypoints,
						usage: { type: 'generations', generations: 0.1 }
					}
				});
			if (path.endsWith('/animate-pixminimax') || path.endsWith('/animate-with-skeleton-v3')) {
				if (body.direction === options.refuse) {
					// Answer only once the other three views have their renders and joint checks, so this one alone stops.
					for (let wait = 0; (finished.size < 3 || checked < 3) && wait < 200; wait++)
						await new Promise((resolve) => setTimeout(resolve, 100));
					return route.fulfill({ status: 422, json: { detail: 'Refused by the offline fixture' } });
				}
				const frame =
					body.direction === options.jointless
						? await mark(body.first_frame!.base64)
						: body.direction === options.recolor
							? await mark(body.first_frame!.base64, [40, 200, 230])
							: body.first_frame!.base64;
				const id = `skeleton-move-${jobs.size}-${body.direction}`;
				jobs.set(id, {
					images: Array.from({ length: body.keypoints?.length ?? body.frame_count! }, () => frame)
				});
				return route.fulfill({ json: { background_job_id: id } });
			}
			return route.abort();
		}
		const id = path.split('/').pop()!,
			job = jobs.get(id);
		if (job) {
			finished.add(id);
			return route.fulfill({
				json: {
					id,
					status: 'completed',
					created_at: '',
					usage: { type: 'generations', generations: 2 },
					last_response: { images: job.images.map((base64) => ({ type: 'base64', base64 })) }
				}
			});
		}
		return route.abort();
	});
	return posts;
}

/** Generating returns to Moves, where the running move's row opens its progress, which opens its review when ready. */
async function showMoveProgress(page: Page) {
	await page
		.locator('[data-trail="moves.openRunning"], [data-trail="moves.openQueued"]')
		.first()
		.click();
	return page.getByRole('dialog', { name: /^(New move|Redraw .+)$/ });
}

async function generateNewSkeletonMove(page: Page, template: string) {
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const form = creationPanel(page, 'New move');
	await form
		.getByRole('combobox', { name: 'Action', exact: true })
		.selectOption(template.toLowerCase());
	await form.getByRole('button', { name: /^Advanced/ }).click();
	await modelPicker(form).selectOption('skeleton-v3');
	await form.getByRole('button', { name: /^Generate / }).click();
	return showMoveProgress(page);
}

test('a new move whose one view stopped saves its finished views for free and ends the hold', async ({
	page,
	context
}, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-finished-views-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);
	const posts = await skeletonMoveApi(page, context, { refuse: 'west' });
	const sheet = await generateNewSkeletonMove(page, 'Idle');
	const paid = sheet.getByRole('region', { name: 'Paid results', exact: true });
	await expect(paid).toBeVisible({ timeout: 45_000 });
	await expect(paid).toContainText('West · Stopped');
	const save = paid.getByRole('button', { name: /^Save the finished views/ });
	await expect(save).toContainText('Free');
	await expect(paid).toContainText(
		'Saves South, East, and North for free, after review. West did not finish and is left out'
	);
	const sent = posts.length;
	await save.click();
	const review = page.getByRole('dialog', { name: 'Review move', exact: true });
	await review.getByRole('button', { name: 'Save move', exact: true }).click({ timeout: 45_000 });
	await expect(review).toBeHidden();
	// Saving offers equipment for the new move as a separate priced step; closing it buys nothing.
	const animate = page.getByRole('dialog', { name: 'Generate items', exact: true });
	await animate.getByRole('button', { name: 'Close', exact: true }).click();
	expect(posts.length).toBe(sent);
	const saved = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts';
		const s = await import(statePath),
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id),
			base = rec.manifest.items.find((it: { id: string }) => it.id === rec.manifest.rig.baseItem);
		return {
			views: Object.keys(base.layers[0].cells.idle ?? {}),
			hold: !!s.moving.error,
			record: (await db.get('projects', 'studio-move'))?.status ?? null
		};
	});
	expect(saved).toEqual({ views: ['south', 'east', 'north'], hold: false, record: null });
	// No failed-move hold: a new move opens on a fresh form.
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await expect(
		creationPanel(page, 'New move').getByRole('combobox', { name: 'Action', exact: true })
	).toBeVisible();
	await expect(page.getByRole('region', { name: 'Paid results', exact: true })).toHaveCount(0);
});

test('a replacement missing only numeric body checks lands in the staged review with a free Save', async ({
	page,
	context
}, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-numbers-only-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);
	const posts = await skeletonMoveApi(page, context, { recolor: 'east' });
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await openClipTool(page, /^Redraw/);
	const sheet = page.getByRole('region', { name: /^Redraw / });
	await sheet
		.getByRole('group', { name: 'Directions to redraw' })
		.getByRole('button', { name: 'West direction', exact: true })
		.click();
	await sheet.getByRole('button', { name: /^Replace Walk views/ }).click();
	await showMoveProgress(page);
	const review = page.getByRole('dialog', { name: 'Review move', exact: true });
	const replace = review.getByRole('button', { name: 'Replace move', exact: true });
	await expect(replace).toBeEnabled({ timeout: 45_000 });
	// The paid frames are kept for a free choice: Save leads, Discard is beside it, and no paid re-roll leads.
	await expect(replace).toHaveAttribute('data-variant', 'primary');
	await expect(review.getByRole('button', { name: 'Discard draft', exact: true })).toBeEnabled();
	await expect(review.getByRole('button', { name: 'Regenerate…', exact: true })).toHaveAttribute(
		'data-variant',
		'outline'
	);
	await expect(review.getByText('Regenerate this move before saving it.')).toHaveCount(0);
	await expect(page.getByText(/still fails body-pose quality checks/)).toHaveCount(0);
	const sent = posts.length;
	await replace.click();
	await expect(review).toBeHidden();
	const east = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts';
		const s = await import(statePath),
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id);
		return {
			draft: !!rec.moveReviews?.walk,
			hold: !!s.moving.error,
			posed: !!rec.manifest.rig.animations.find((a: { id: string }) => a.id === 'walk').sources
				?.east
		};
	});
	expect(east).toEqual({ draft: false, hold: false, posed: true });
	expect(posts.length).toBe(sent);
});

test('a view kept without poses names the move and view to make again before equipment', async ({
	page,
	context
}, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-keep-unposed-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const { itemId } = await targetedRepairFixture(page);
	const posts = await skeletonMoveApi(page, context, { jointless: 'west' });
	const sheet = await generateNewSkeletonMove(page, 'Idle');
	const paid = sheet.getByRole('region', { name: 'Paid results', exact: true });
	const keep = paid.getByRole('button', { name: /^Keep without fitting items/ });
	await expect(keep).toBeVisible({ timeout: 45_000 });
	await expect(keep).toContainText('Free');
	await expect(paid).toContainText('Saves the body frames as they are, for free.');
	const sent = posts.length;
	await keep.click();
	await expect
		.poll(
			() =>
				page.evaluate(async () => {
					const statePath = '/src/studio/state.svelte.ts',
						dbPath = '/src/lib/store/db.ts';
					const s = await import(statePath),
						db = await import(dbPath);
					const rec = await db.get('projects', s.doc.id),
						idle = rec.manifest.rig.animations.find((a: { id: string }) => a.id === 'idle');
					return idle && { redo: rec.rigQa?.redo, posed: Object.keys(idle.sources ?? {}) };
				}),
			{ timeout: 30_000 }
		)
		.toEqual({ redo: ['idle/west'], posed: ['south', 'east', 'north'] });
	expect(posts.length).toBe(sent);
	const animate = page.getByRole('dialog', { name: 'Generate items', exact: true });
	if (await animate.isVisible())
		await animate.getByRole('button', { name: 'Close', exact: true }).click();
	if (await sheet.isVisible())
		await sheet.getByRole('button', { name: 'Close', exact: true }).click();
	// The Moves list marks the joint check, and equipment can still be fitted.
	await equipmentMode(page, 'Moves');
	await expect(
		page.getByRole('button', { name: /^Idle .*Joints not found: redraw it to animate items on it/ })
	).toBeVisible();
	// The item's details price a joint check on the frozen view before fitting; nothing is bought yet.
	await page.evaluate(async (itemId) => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.ui.anim = 'idle';
		s.wear(itemId);
		s.pick(itemId);
	}, itemId);
	const details = await selectedItemDetails(page);
	await openItemSection(details, 'Moves & States');
	await expect(details).toContainText('Find joints, then reuse');
	expect(posts.length).toBe(sent);
	// Automatic fitting can prepare both items. Direct redraw and making a copy for this body remain available.
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await page.evaluate(async (itemId) => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts',
			s = await import(statePath),
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id),
			source = rec.manifest.items.find((it: { id: string }) => it.id === itemId),
			clone = structuredClone(source),
			copied = structuredClone(source);
		clone.id = 'extra-helm';
		clone.name = 'Extra helm';
		clone.slot = 'head';
		for (const layer of clone.layers) {
			delete layer.cells.idle?.west;
			delete layer.cells.idle?.east;
		}
		clone.coverage = clone.coverage.filter((key: string) => !/^idle\/(west|east)\//.test(key));
		// A copy from another body cannot be posed here: no offer and no unposed note, only making one for this character.
		copied.id = 'copied-vest';
		copied.name = 'Copied vest';
		copied.slot = 'feet';
		copied.baseHash = 'sha256:otherbody';
		copied.copiedFrom = { id: 'other-body', name: 'Other body' };
		for (const layer of copied.layers) delete layer.cells.idle?.west;
		copied.coverage = copied.coverage.filter((key: string) => !key.startsWith('idle/west/'));
		rec.manifest.items.push(clone, copied);
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
		if (s.doc.items.head !== clone.id) s.wear(clone.id);
		if (s.doc.items.feet !== copied.id) s.wear(copied.id);
		if (s.doc.items.main_hand !== itemId) s.wear(itemId);
		// The demo's other worn items are partial too; leave only these three so each way on is unambiguous.
		for (const slot of ['torso_inner', 'back', 'hair'])
			if (s.doc.items[slot]) s.wear(s.doc.items[slot]);
		s.ui.anim = 'idle';
		s.ui.dir = 'west';
		s.ui.all = false;
	}, itemId);
	await inspectStage(page);
	const stageNote = page.locator('.stage-note');
	await expect(stageNote).toContainText('Find joints, then reuse');
	await stageNote.getByRole('button', { name: /^Other ways/ }).click();
	const ways = page.getByRole('dialog', { name: 'Generate items for Idle', exact: true });
	const fit = modelPicker(ways);
	await fit.open();
	await expect(fit.rows.filter({ hasText: 'Redraw on this move' })).toBeEnabled();
	await page.keyboard.press('Escape');
	await ways.getByRole('button', { name: 'Close', exact: true }).click();
	await inspectStage(page);
	const quickFit = stageNote.getByRole('button', {
		name: /(?:Reuse the design|Redraw on this move|Find joints, then reuse)/
	});
	await expect(quickFit).toContainText('gens');
	await expect(stageNote.getByRole('button', { name: /^Make copy for self/ })).toBeVisible();
	expect(posts.length).toBe(sent);

	await page.setViewportSize({ width: 390, height: 844 });
	await expect
		.poll(() =>
			quickFit.evaluate((button) => {
				const summary = button.closest('.stage-note')!.querySelector('.stage-note-summary');
				const text = document.createRange();
				text.selectNodeContents(button);
				const bounds = button.getBoundingClientRect();
				return (
					!!summary &&
					summary.getBoundingClientRect().bottom <= bounds.top &&
					[...text.getClientRects()].every(
						(rect) => rect.left >= bounds.left && rect.right <= bounds.right
					)
				);
			})
		)
		.toBe(true);

	// A queued copy offers no fit here. Hold the queue as the connection completes so no fit needs to run.
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			appPath = '/src/lib/app.svelte.ts',
			s = await import(statePath),
			{ app } = await import(appPath);
		app.key = '';
		s.moving.queued = [
			{
				projectId: s.doc.id,
				spec: { id: 'idle', items: ['copied-vest'], frames: 4, seed: 1, itemsOnly: true }
			}
		];
	});
	await quickFit.click();
	await expect(page.getByRole('dialog', { name: /Connect/ })).toBeVisible();
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath);
		s.moving.spec = { id: 'walk', items: [], frames: 4, seed: 2 };
		s.moving.projectId = s.doc.id;
		s.moving.done = false;
		s.connected();
	});
	const queuedItems = () =>
		page.evaluate(async () => {
			const statePath = '/src/studio/state.svelte.ts',
				s = await import(statePath);
			return s.moving.queued.map((q: { spec: { items: string[] } }) => [...q.spec.items]);
		});
	await expect.poll(async () => (await queuedItems()).slice(1).flat()).toContain('extra-helm');
	const queued = await queuedItems();
	expect(queued[0]).toEqual(['copied-vest']);
	expect(queued.slice(1).flat()).not.toContain('copied-vest');
	await expect(page.getByRole('dialog', { name: 'New move', exact: true })).toBeVisible();
	expect(posts.length).toBe(sent);
});

test('an item missing a standing view restores it from its saved design for free', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		if (route.request().method() === 'POST') posts.push(route.request().url());
		await route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const { itemId, itemName } = await targetedRepairFixture(page);
	// As a free copy leaves it when one standing body frame did not match its source: every view but south.
	const standing = (id: string) =>
		page.evaluate(async (id) => {
			const statePath = '/src/studio/state.svelte.ts',
				dbPath = '/src/lib/store/db.ts',
				s = await import(statePath),
				db = await import(dbPath);
			const rec = await db.get('projects', s.doc.id),
				item = rec.manifest.items.find((it: { id: string }) => it.id === id);
			// A view counts when it is recorded as covered and every layer stores its frame.
			return (item.coverage as string[])
				.filter(
					(key) =>
						key.startsWith('default/') &&
						item.layers.every(
							(layer: { cells: Record<string, Record<string, unknown[]>> }) =>
								layer.cells.default?.[key.split('/')[1]]?.length === 1
						)
				)
				.sort();
		}, id);
	await page.evaluate(async (itemId) => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts',
			s = await import(statePath),
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id),
			item = rec.manifest.items.find((it: { id: string }) => it.id === itemId);
		item.coverage = item.coverage.filter((key: string) => key !== 'default/south/0');
		for (const layer of item.layers) delete layer.cells.default.south;
		item.provenance[0].produced = rec.manifest.rig.directions.map(
			(d: { id: string }) => `rest/${d.id}/0`
		);
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
	}, itemId);
	expect(await standing(itemId)).not.toContain('default/south/0');
	await pickItem(page, itemName);
	const details = await selectedItemDetails(page);
	const restore = details.getByRole('button', { name: /^Restore standing view/ });
	await expect(restore).toContainText('Free');
	await expect(details).toContainText('Uses the saved design for south. No generation needed.');
	await restore.click();
	await expect(page.locator('.bu-toast').last()).toContainText(
		`Restored ${itemName} facing south. No generations used.`
	);
	await expect(restore).toHaveCount(0);
	expect(await standing(itemId)).toContain('default/south/0');
	expect(posts).toEqual([]);
});

test('a custom move replacement keeps its name and reviews eligible equipment and costs', async ({
	page
}, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts',
			s = await import(statePath),
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id),
			m = rec.manifest;
		const sword = m.items.find((item: { slot: string }) => item.slot === 'main_hand');
		sword.dressed = { east: sword.dressed.east };
		const custom = m.rig.animations.find((a: { id: string }) => a.id === 'walk');
		custom.id = 'idle';
		custom.sources.east.motion = 'pixminimax:idle, shift weight to the leading foot';
		custom.sources.west.route = 'v3';
		custom.sources.west.motion = 'v3:idle, shift weight to the leading foot';
		for (const item of m.items)
			for (const layer of item.layers)
				if (layer.cells?.walk) {
					layer.cells.idle = layer.cells.walk;
					delete layer.cells.walk;
				}
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
	});
	await equipmentMode(page, 'Moves');
	const redraw = async (name: string) => {
		await page.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
		await openClipTool(page, /^Redraw/);
	};
	await redraw('Cross punch');
	const sheet = page.getByRole('region', { name: /^Redraw / });
	// Back returns to the move's View and edit window, which closes for the next move's.
	const leaveRedraw = async (move: string) => {
		await page.getByRole('button', { name: `Back to ${move}`, exact: true }).click();
		await page
			.locator('dialog.clip-window[open]')
			.getByRole('button', { name: 'Close', exact: true })
			.click();
	};
	await expect(sheet).toHaveAccessibleName('Redraw Cross punch');
	await expect(sheet.getByRole('combobox', { name: 'Action', exact: true })).toHaveCount(0);
	const replacePunch = sheet.getByRole('button', { name: /^Replace Cross punch views/ });
	// Cross punch was made from a ready-made action, so its redraw repeats that until it is turned into a description.
	await sheet.getByRole('button', { name: 'Use as custom action', exact: true }).click();
	await sheet.getByRole('textbox', { name: 'Describe the replacement', exact: true }).fill('');
	await expect(replacePunch).toBeDisabled();
	await sheet
		.getByRole('textbox', { name: 'Describe the replacement', exact: true })
		.fill('Punch across the body');
	await expect(replacePunch).toBeEnabled();
	// Leaving keeps the typed replacement for the session without asking.
	await leaveRedraw('Cross punch');
	await expect(page.getByRole('alertdialog')).toHaveCount(0);
	await redraw('Idle');
	await expect(sheet).toHaveAccessibleName('Redraw Idle');
	const replace = sheet.getByRole('button', { name: /^Replace Idle views/ });
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the replacement', exact: true })
	).toHaveValue('idle, shift weight to the leading foot');
	await sheet.getByRole('textbox', { name: 'Describe the replacement', exact: true }).fill('');
	await expect(replace).toBeDisabled();
	await expect(sheet).toContainText('Describe this move before generating it.');
	await sheet
		.getByRole('textbox', { name: 'Describe the replacement', exact: true })
		.fill('Step sideways and shift weight to the leading foot');
	await expect(replace).toBeEnabled();
	await expect(replace).toContainText('Connect PixelLab');
	const sword = sheet.getByRole('checkbox', { name: /Steel longsword/ });
	await expect(sword).toHaveCount(0);
	await expect(sheet).toContainText('Body only. Your items are safe.');
	const directions = sheet.getByRole('group', { name: 'Directions to redraw' });
	const west = directions.getByRole('button', { name: 'West direction', exact: true });
	const east = directions.getByRole('button', { name: 'East direction', exact: true });
	await west.click();
	await directions.getByRole('button', { name: 'South direction', exact: true }).click();
	await directions.getByRole('button', { name: 'North direction', exact: true }).click();
	await expect(sword).toHaveCount(0);
	await west.click();
	await expect(sword).toHaveCount(0);
	await east.click();
	await expect(sheet.getByRole('textbox', { name: 'Describe the replacement' })).toHaveValue(
		'Step sideways and shift weight to the leading foot'
	);
	await expect(replace).toBeEnabled();
	const advanced = sheet.getByRole('button', { name: /^Advanced/ });
	// Closed, Advanced still names the model the redraw will use.
	await expect(advanced).toContainText('Short moves');
	await expect(sheet.getByText('Kept: 8 frames', { exact: true })).toBeVisible();
	await expect(modelPicker(sheet)).not.toBeVisible();
	await advanced.click();
	await expect(advanced).toContainText('Short moves');
	await expect(sheet.getByRole('slider', { name: 'Frames', exact: true })).toHaveCount(0);
	await expect(sheet.getByText('Kept: 8 frames', { exact: true })).toBeVisible();
	const model = modelPicker(sheet);
	await expect(model).toHaveAttribute('value', 'v3');
	await expect(sheet).toContainText('Body only. Your items are safe.');
	await east.click();
	await expect(model).toHaveAttribute('value', 'skeleton-v3');
	await expect(sheet.getByRole('textbox', { name: 'Describe the replacement' })).toHaveValue(
		'Step sideways and shift weight to the leading foot'
	);
	await model.selectOption('pixminimax');
	await east.click();
	await expect(model).toHaveAttribute('value', 'pixminimax');
	await model.selectOption('skeleton-v3');
	await expect(sheet.getByRole('button', { name: 'End frame', exact: true })).toBeDisabled();
	const start = sheet.getByRole('button', { name: 'Start frame', exact: true });
	await start.click();
	await sheet.getByRole('button', { name: 'From device', exact: true }).click();
	const startWarning = page.getByRole('alertdialog', { name: 'Use a custom start frame?' });
	await expect(startWarning).toBeVisible();
	await startWarning.getByRole('button', { name: 'Keep default' }).click();
	const transfer = await page.evaluateHandle(
		(bytes) => {
			const data = new DataTransfer();
			data.items.add(new File([new Uint8Array(bytes)], 'start.png', { type: 'image/png' }));
			return data;
		},
		Array.from(readFileSync('dev-fixtures/s4rig/walk_east_0.png'))
	);
	await start.dispatchEvent('drop', { dataTransfer: transfer });
	await expect(startWarning).toBeVisible();
	await expect(start).not.toContainText('start.png');
	await startWarning.getByRole('button', { name: 'Continue', exact: true }).click();
	await expect(start).toContainText('start.png');
	await leaveRedraw('Idle');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('custom');
	const custom = page.getByRole('textbox', { name: 'Describe the motion', exact: true });
	await custom.fill('jumping in place');
	const add = creationPanel(page, 'New move');
	await expect(add.getByRole('button', { name: /^Generate / })).toBeEnabled();
	await expect(add.getByText('Directions to redraw')).toHaveCount(0);
	const loop = add.getByRole('switch', { name: 'Loop', exact: true });
	await expect(loop).not.toBeChecked();
	await expect(add.getByRole('slider', { name: 'Frames', exact: true })).toBeVisible();
	const addAdvanced = add.getByRole('button', { name: /^Advanced/ });
	const addModel = modelPicker(add);
	if (!(await addModel.isVisible())) await addAdvanced.click();
	await addModel.selectOption('v3');
	const frameTabs = add.getByRole('tablist', { name: 'Start and end frames', exact: true });
	const directionTabs = frameTabs.getByRole('tab');
	const firstDirection = directionTabs.first();
	const lastDirection = directionTabs.last();
	await firstDirection.click();
	await loop.check();
	const end = add.getByRole('button', { name: 'End frame', exact: true });
	await expect(end).toContainText('Same as start');
	const originalViewport = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 700 });
	const frameHelp = add.getByRole('button', { name: 'Start and end frames', exact: true });
	await frameHelp.click();
	const frameTooltip = page.getByRole('tooltip').filter({ hasText: 'guide the opening pose' });
	await expect(frameTooltip).toBeVisible();
	await expect(frameTooltip).toContainText('make a loop smoother');
	await frameHelp.press('Escape');
	await expect(frameTooltip).toBeHidden();
	await expect(add).toBeVisible();
	await expect(frameTabs).toHaveCount(1);
	await expect(directionTabs).toHaveCount(4);
	for (const name of ['South', 'East', 'North', 'West']) {
		await expect(frameTabs.getByRole('tab', { name, exact: true })).toHaveCount(1);
	}
	const frameCopy = end.locator('.reference-copy');
	await expect(frameCopy).toBeVisible();
	await expect
		.poll(() =>
			end.evaluate((tile) => {
				const box = tile.getBoundingClientRect();
				const copy = tile.querySelector('.reference-copy')!.getBoundingClientRect();
				return copy.top >= box.top && copy.bottom <= box.bottom;
			})
		)
		.toBe(true);
	// Paste sits beside Remove, inside the tile, without covering it.
	const endPaste = (await end
		.locator('xpath=..')
		.getByRole('button', { name: 'Paste from clipboard', exact: true })
		.boundingBox())!;
	const endRemove = (await add
		.getByRole('button', { name: 'Remove end frame', exact: true })
		.boundingBox())!;
	const endTile = (await end.boundingBox())!;
	expect(endPaste.x + endPaste.width).toBeLessThanOrEqual(endRemove.x + 1);
	expect(endPaste.x).toBeGreaterThanOrEqual(endTile.x);
	expect(endPaste.y).toBeGreaterThanOrEqual(endTile.y);
	expect(endPaste.y + endPaste.height).toBeLessThanOrEqual(endTile.y + endTile.height);
	await page.setViewportSize(originalViewport);
	await add.getByRole('button', { name: 'Remove end frame', exact: true }).click();
	await expect(end).toContainText('No end frame');
	await end.click();
	const [endPicker] = await Promise.all([
		page.waitForEvent('filechooser'),
		add.getByRole('button', { name: 'From device', exact: true }).click()
	]);
	await endPicker.setFiles('dev-fixtures/s4rig/walk_east_1.png');
	await expect(end).toContainText('walk_east_1.png');
	const addStart = add.getByRole('button', { name: 'Start frame', exact: true });
	await addStart.click();
	await add.getByRole('button', { name: 'Same as end', exact: true }).click();
	await expect(addStart).toContainText('walk_east_1.png');
	await firstDirection.press('End');
	await expect(lastDirection).toBeFocused();
	await expect(lastDirection).toHaveAttribute('aria-selected', 'true');
	await expect(end).toContainText('Same as start');
	await lastDirection.press('Home');
	await expect(firstDirection).toBeFocused();
	await expect(end).toContainText('walk_east_1.png');
	await add.getByRole('button', { name: 'Remove reference', exact: true }).click();
	await loop.click();
	const reset = page.getByRole('alertdialog', { name: 'Change loop and reset end frames?' });
	await reset.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(loop).toBeChecked();
	await expect(end).toContainText('walk_east_1.png');
	// Browser Back answers the question with its safe choice too, and stays on New move.
	await loop.click();
	await expect(reset).toBeVisible();
	await page.goBack();
	await expect(reset).toHaveCount(0);
	await expect(loop).toBeChecked();
	await expect(end).toContainText('walk_east_1.png');
	await loop.click();
	await reset.getByRole('button', { name: 'Change loop', exact: true }).click();
	await expect(loop).not.toBeChecked();
	await expect(end).toContainText('No end frame');
	await expect(add.getByRole('button', { name: 'Ride', exact: true })).toHaveCount(0);
	for (const action of ['walk', 'run']) {
		await add.getByRole('combobox', { name: 'Action', exact: true }).selectOption(action);
		await add.getByRole('button', { name: 'Use as custom action', exact: true }).click();
		await expect(custom).toHaveValue(/continuous even strides/);
		await expect(loop).toBeChecked();
		await expect(end).toContainText('Same as start');
	}
	await end.click();
	await add
		.getByRole('combobox', { name: 'From this character', exact: true })
		.selectOption('default/0');
	await expect(end).toContainText('Standing');
});

async function oversizedItemFixture(page: Page, itemId: string) {
	await page.evaluate(async (id) => {
		const sPath = '/src/studio/state.svelte.ts',
			s = await import(sPath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const pPath = '/src/lib/store/project.ts',
			projectModule = await import(pPath),
			iPath = '/src/lib/items/items.ts',
			items = await import(iPath),
			pngPath = '/src/lib/image/pngraw.ts',
			png = await import(pngPath),
			rigPath = '/src/lib/rig/rig.ts',
			rig = await import(rigPath);
		const ctx = await projectModule.loadProject(s.doc.id),
			item = ctx.rec.manifest.items.find((it: { id: string }) => it.id === id),
			padded = new Map<string, string>();
		const pad = async (hash: string) => {
			if (!padded.has(hash)) {
				const image = items.padImg(ctx.project.images.get(hash), 16);
				const cell = await rig.cellHash(image);
				await db.put('blobs', cell.slice(7), new Blob([await png.encodePngBytes(image)]));
				padded.set(hash, cell);
			}
			return padded.get(hash);
		};
		for (const layer of item.layers) {
			layer.cell = { w: 96, h: 96 };
			layer.pivot = { x: ctx.rec.manifest.rig.pivot.x + 16, y: ctx.rec.manifest.rig.pivot.y + 16 };
			for (const dirs of Object.values(layer.cells) as any[])
				for (const [dir, cells] of Object.entries(dirs) as [string, (string | null)[]][])
					dirs[dir] = await Promise.all(cells.map((hash) => (hash ? pad(hash) : null)));
		}
		for (const [dir, hash] of Object.entries(item.dressed ?? {}) as [string, string][])
			item.dressed[dir] = await pad(hash);
		await db.put('projects', s.doc.id, ctx.rec);
		await s.openProject(s.doc.id);
		s.ui.anim = 'walk';
		s.ui.dir = 'west';
		s.pick(id);
	}, itemId);
}

test('targeted move replacement scopes views, estimates and retained drafts before any paid work', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	const enhancements: {
		action: string;
		engine: string;
		frame_count: number;
		end: string;
	}[] = [];
	await context.route('https://api.pixellab.ai/**', async (r) => {
		if (r.request().method() === 'GET' && new URL(r.request().url()).pathname.endsWith('/balance'))
			await r.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 1 }
				}
			});
		else if (
			r.request().method() === 'GET' &&
			new URL(r.request().url()).pathname.includes('/characters/')
		)
			await r.fulfill({ status: 404, json: { detail: 'Not available on this account' } });
		else if (new URL(r.request().url()).pathname.endsWith('/enhance-animation-v3-prompt')) {
			const { action, engine, frame_count, first_frame, last_frame } = r.request().postDataJSON();
			// Which end frame the enhancer saw: none, the start again (a loop), or another image.
			const end = !last_frame
				? 'none'
				: last_frame.base64 === first_frame.base64
					? 'start'
					: 'other';
			enhancements.push({ action, engine, frame_count, end });
			await r.fulfill({ json: { enhanced_prompt: 'Swing each arm in time with the strides' } });
		} else {
			posts.push(r.request().method());
			await r.abort();
		}
	});
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const fixture = await targetedRepairFixture(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await openClipTool(page, /^Redraw/);
	const sheet = page.getByRole('region', { name: /^Redraw / });
	const directions = sheet.getByRole('group', { name: 'Directions to redraw' });
	const east = directions.getByRole('button', { name: 'East direction', exact: true });
	const west = directions.getByRole('button', { name: 'West direction', exact: true });
	await expect(directions).toHaveAccessibleDescription(/Replacing these views hides equipment/);
	await expect(east).toHaveAttribute('aria-pressed', 'true');
	await expect(west).toHaveAttribute('aria-pressed', 'true');
	await expect(directions.getByRole('button', { name: 'South direction' })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	await expect(directions.getByRole('button', { name: 'North direction' })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	await expect(sheet.getByRole('checkbox', { name: new RegExp(fixture.itemName) })).toHaveCount(0);
	await expect(sheet.getByRole('button', { name: /^Replace Walk views/ })).toContainText(
		'Connect PixelLab'
	);
	await east.press('Space');
	await west.click();
	await expect(sheet.getByRole('button', { name: /^Replace Walk views/ })).toBeDisabled();
	await east.click();
	await expect(sheet.getByRole('button', { name: /^Replace Walk views/ })).toContainText(
		'Connect PixelLab'
	);
	// Walk was made from a ready-made action, so its redraw repeats that until it is turned into a description.
	await sheet.getByRole('button', { name: 'Use as custom action', exact: true }).click();
	const model = modelPicker(sheet);
	if (!(await model.isVisible())) await sheet.getByRole('button', { name: /^Advanced/ }).click();
	await expect(
		sheet.getByRole('group', { name: 'Start and end frames East', exact: true })
	).toBeVisible();
	await sheet.getByRole('button', { name: /^Replace Walk views/ }).click();
	await page
		.getByRole('dialog', { name: 'Connect PixelLab' })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	// Connect opened over the redraw, which keeps its input.
	await expect(east).toHaveAttribute('aria-pressed', 'true');
	await expect(west).toHaveAttribute('aria-pressed', 'false');
	await page.evaluate(() => {
		const original = IDBObjectStore.prototype.put;
		let queueAdmission = false;
		window.addEventListener('test-allow-redraw-admission', () => (queueAdmission = true), {
			once: true
		});
		IDBObjectStore.prototype.put = function (value, key) {
			if (key === 'studio-move' && value.status === 'running') {
				if (value.spec.activityScope)
					throw new Error('Offline repair persistence stopped before paid work');
				if (!queueAdmission) throw new Error('Offline repair queue admission stopped');
			}
			return original.call(this, value, key);
		};
	});
	await sheet.getByRole('button', { name: /^Replace Walk views/ }).click();
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab' });
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('synthetic-targeted-repair-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	expect(posts).toEqual([]);
	const prompt = sheet.getByRole('textbox', { name: 'Describe the replacement', exact: true });
	const originalPrompt = await prompt.inputValue();
	const enhance = sheet.getByRole('button', { name: 'Enhance', exact: true });
	await expect(enhance).toHaveAccessibleDescription(/0\.05 gens/);
	await enhance.click();
	await expect(prompt).toHaveValue('Swing each arm in time with the strides');
	await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(prompt).toHaveValue(originalPrompt);
	// This redraw uses Skeleton V3, which takes no end frame, so Enhance sees none either.
	expect(enhancements).toEqual([
		{ action: originalPrompt, engine: 'pixminimax', frame_count: 8, end: 'none' }
	]);
	const replaceViews = sheet.getByRole('button', { name: /^Replace Walk views/ });
	await expect(replaceViews).toHaveAccessibleDescription(/~6 gens/);
	await replaceViews.click();
	await expect(page.locator('.toast')).toContainText('Offline repair queue admission stopped');
	await expect(prompt).toHaveValue(originalPrompt);
	await expect(east).toHaveAttribute('aria-pressed', 'true');
	await expect(west).toHaveAttribute('aria-pressed', 'false');
	expect(posts).toEqual([]);
	await page.evaluate(() => window.dispatchEvent(new Event('test-allow-redraw-admission')));
	await replaceViews.click();
	const progress = await showMoveProgress(page);
	await expect(progress).toContainText('Offline repair persistence stopped before paid work');
	const scope = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		return s.moving.spec;
	});
	expect(scope).toMatchObject({
		id: 'walk',
		motionSource: 'standalone',
		replace: true,
		dirs: ['east'],
		items: [],
		reviewBeforePublish: true,
		poseStyle: 'visible-side-v1'
	});
	const suggestion = progress.getByRole('button', { name: /^Review Skeleton V3/ });
	await expect(suggestion).toHaveCount(0);
	const before = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		const messagePath = '/src/lib/message.ts';
		const { LocalizedError } = await import(messagePath);
		const manifest = state.store.project.manifest;
		for (const item of manifest.items)
			if (item.id !== manifest.rig.baseItem && !state.moving.spec.items.includes(item.id))
				for (const layer of item.layers) if (layer.cells?.walk) delete layer.cells.walk.east;
		state.moving.spec = {
			...state.moving.spec,
			animation: {
				model: 'pixminimax',
				frameCount: 8,
				references: { east: { end: { width: 64, height: 64, base64: 'unused-end' } } }
			}
		};
		state.moving.error = new LocalizedError(
			'Fixture QA failure',
			'create.errors.replacementFailsQa'
		);
		return JSON.stringify(manifest);
	});
	await expect(suggestion).toContainText('~6 gens');
	await suggestion.click();
	const review = page.getByRole('dialog', { name: 'Review Skeleton V3', exact: true });
	await expect(review).toContainText('8 frames');
	await expect(review).toContainText('Directions: East');
	await expect(review).toContainText('End frame: Not available for this model');
	await expect(review.getByRole('checkbox', { name: new RegExp(fixture.itemName) })).toHaveCount(0);
	await expect(review.getByRole('button', { name: /^Replace Walk views/ })).toContainText(
		'~6 gens'
	);
	await review.getByRole('button', { name: 'Back', exact: true }).click();
	await expect(suggestion).toBeVisible();
	const after = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		return {
			manifest: JSON.stringify(state.store.project.manifest),
			model: state.moving.spec.animation.model
		};
	});
	expect(after).toEqual({ manifest: before, model: 'pixminimax' });
	await page.evaluate(async (manifest) => {
		const state = await import('/src/studio/state.svelte.ts' as string);
		const db = await import('/src/lib/store/db.ts' as string);
		const { app } = await import('/src/lib/app.svelte.ts' as string);
		const record = await db.get('projects', state.doc.id);
		record.manifest = JSON.parse(manifest);
		await db.put('projects', state.doc.id, record);
		app.keyRejected = true;
	}, before);
	await suggestion.click();
	await review.getByRole('button', { name: /^Replace Walk views/ }).click();
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('synthetic-reconnected-repair-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(progress).toContainText('Offline repair persistence stopped before paid work');
	const confirmed = await page.evaluate(async () => {
		const state = await import('/src/studio/state.svelte.ts' as string);
		return state.moving.spec;
	});
	expect(confirmed).toMatchObject({
		id: 'walk',
		replace: true,
		dirs: ['east'],
		items: [],
		reviewBeforePublish: true,
		animation: { model: 'skeleton-v3', frameCount: 8 },
		seed: expect.any(Number)
	});
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		state.moving.spec.animation.model = 'skeleton-v3';
	});
	await expect(suggestion).toHaveCount(0);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		const walk = state.store.project.manifest.rig.animations.find(
			(clip: { id: string }) => clip.id === 'walk'
		);
		Object.assign(walk.sources.east, { route: 'v3', motion: 'v3:walk' });
		state.moving.error = '';
		state.moving.spec = { ...state.moving.spec, itemsOnly: true, replace: false };
		state.moving.qualityDirs = ['east'];
		state.moving.done = true;
	});
	const completed = page.getByRole('dialog', { name: 'Adding items to Walk', exact: true });
	await completed.getByRole('button', { name: /^Review Skeleton V3/ }).click();
	await expect(review).toContainText('Directions: East');
	await expect(review.getByRole('button', { name: /^Replace Walk views/ })).toContainText(
		'~6 gens'
	);
	await review.getByRole('button', { name: 'Back', exact: true }).click();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		const walk = state.store.project.manifest.rig.animations.find(
			(clip: { id: string }) => clip.id === 'walk'
		);
		walk.cells = 16;
		for (const source of Object.values(walk.sources) as { keypoints: unknown[] }[])
			source.keypoints = [...source.keypoints, ...source.keypoints];
		state.moving.qualityDirs = ['east'];
	});
	await expect(completed.getByRole('button', { name: /^Review Skeleton V3/ })).toHaveCount(0);
	expect(posts).toEqual([]);
	expect(errors).toEqual([]);
});

test('a Move menu makes a reviewed copy while keeping the original motion', async ({
	page,
	context
}, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixellabApiKey', 'synthetic-move-copy-key');
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page, true);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts';
		const s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
		const db = (await import(dbPath)) as typeof import('../../src/lib/store/db.ts');
		const rec = (await db.get('projects', s.doc.id)) as StoredProject;
		const { animations, rest } = rec.manifest.rig;
		const { sources } = animations.find(({ id }) => id === 'walk')!;
		for (const [dir, source] of Object.entries(sources!)) {
			const view = rest![dir as DirectionName]!;
			Object.assign(source!, { reference: view.image, referenceKeypoints: view.keypoints });
		}
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
	});
	const posts = await skeletonMoveApi(page, context, {});
	const frames = () =>
		page.evaluate(async () => {
			const path = '/src/studio/state.svelte.ts';
			const { store } = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
			const { items, rig } = store.project!.manifest;
			return items.find(({ id }) => id === rig.baseItem)!.layers[0].cells;
		});
	const original = (await frames())!.walk;
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Make copy with new motion…', exact: true }).click();
	const dialog = page.getByRole('region', { name: 'Make copy with new motion', exact: true });
	const name = dialog.getByRole('textbox', { name: 'Name', exact: true });
	const description = dialog.getByRole('textbox', { name: 'Describe the motion', exact: true });
	await expect(name).toHaveValue('Walk copy');
	await expect(description).toHaveValue(/walk/i);
	await expect(dialog.getByRole('group', { name: 'Directions to redraw' })).toHaveCount(0);
	await dialog.getByRole('button', { name: /^Advanced/ }).click();
	await modelPicker(dialog).selectOption('skeleton-v3');
	await name.fill('Walk');
	await expect(dialog.getByRole('button', { name: /^Generate / })).toBeDisabled();
	await name.fill('Brisk walk copy');
	const generate = dialog.getByRole('button', { name: /^Generate Brisk walk copy/ });
	await expect(generate).toContainText('gens');
	expect(posts).toEqual([]);
	await generate.click();
	await page.getByRole('button', { name: /Brisk walk copy.*Review/ }).click({ timeout: 45_000 });
	const review = page.getByRole('dialog', { name: 'Review move', exact: true });
	await expect(review.getByRole('button', { name: 'Replace move', exact: true })).toHaveCount(0);
	// Another attempt at the copy keeps the original's starting artwork.
	await review.getByRole('button', { name: 'Regenerate…', exact: true }).click();
	const again = page.getByRole('region', { name: /^(New move|Redraw .+)$/ });
	const againStart = again.getByRole('radiogroup', { name: 'Starting pose', exact: true });
	await expect(againStart.getByRole('radio', { checked: true })).toHaveAccessibleName(
		'Original starting frame'
	);
	await page.getByRole('button', { name: /^Back to / }).click();
	await page.getByRole('button', { name: /Brisk walk copy.*Review/ }).click();
	await review.getByRole('button', { name: 'Save move', exact: true }).click();
	await expect.poll(async () => !!(await frames())?.['brisk-walk-copy']).toBe(true);
	expect((await frames())!.walk).toEqual(original);

	await page
		.getByRole('dialog', { name: 'Generate items', exact: true })
		.getByRole('button', { name: 'Close', exact: true })
		.click();

	// A preset saves its template and optional wording, so its copy starts from both as one prompt.
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const { store } = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
		const walk = store.project!.manifest.rig.animations.find(({ id }) => id === 'walk')!;
		for (const source of Object.values(walk.sources!))
			source!.motion = 'managed-skeleton-v3:backflip';
		walk.source = {
			endpoint: '/animate-character',
			mode: 'skeleton-v3',
			template_animation_id: 'backflip',
			action_description: 'tuck the knees'
		};
	});
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Make copy with new motion…', exact: true }).click();
	await expect(dialog.getByRole('combobox', { name: 'Action', exact: true })).toHaveCount(0);
	await expect(description).toHaveValue(/backflip[^]*\ntuck the knees$/i);
});

test('a State menu makes a reviewed copy while keeping the original pose', async ({
	page,
	context
}, info) => {
	const requests: EditImagesV2[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					subscription: {
						type: 'generations',
						status: 'active',
						tier: 1,
						generations: 100,
						total: 100
					}
				}
			});
		if (path.endsWith('/edit-images-v2') && route.request().method() === 'POST') {
			const index = requests.push(route.request().postDataJSON());
			return route.fulfill({ status: 202, json: { background_job_id: `pose-variant-${index}` } });
		}
		const job = path.match(/\/background-jobs\/pose-variant-(\d+)$/);
		if (job)
			return route.fulfill({
				json: {
					id: `pose-variant-${job[1]}`,
					status: 'completed',
					created_at: '',
					last_response: {
						images: requests[Number(job[1]) - 1].edit_images.map(({ image }) => image)
					},
					usage: { type: 'generations', generations: 10 }
				}
			});
		return route.fulfill({ status: 404, json: {} });
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	const original = await page.evaluate(async () => {
		const studioPath = '/src/studio/state.svelte.ts';
		const actionsPath = '/src/studio/moveActions.svelte.ts';
		const sourcePath = '/src/studio/stateGenerationSource.ts';
		const studio = (await import(studioPath)) as typeof import('../../src/studio/state.svelte.ts');
		const actions = (await import(
			actionsPath
		)) as typeof import('../../src/studio/moveActions.svelte.ts');
		const { stateGenerationSource } = (await import(
			sourcePath
		)) as typeof import('../../src/studio/stateGenerationSource.ts');
		const projectId = await studio.copyDemo();
		await studio.openProject(projectId);
		const source = actions.stateCaptureSource(studio.store.project!.manifest, 'walk')!;
		const id = actions.stateId('Saved pose');
		await actions.captureState(projectId, 'walk', 4, id, source.version);
		await studio.saveIdentity(projectId, { moveId: id }, 'Practice pose');
		const project = studio.store.project!;
		const pose = stateGenerationSource(project, { clip: id, frame: 0 })!;
		const standing = stateGenerationSource(project, { clip: 'default', frame: 0 })!;
		return {
			id,
			version: pose.version,
			hashes: pose.views.map(({ hash }) => hash),
			standingHashes: standing.views.map(({ hash }) => hash),
			directions: pose.views.map(({ direction }) => direction)
		};
	});
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'More actions for Practice pose', exact: true }).click();
	await expect(
		page.getByRole('menuitem', { name: 'Make copy with new pose…', exact: true })
	).toBeVisible();
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	await page.getByRole('button', { name: 'Move or state actions', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Make copy with new pose…', exact: true }).click();
	const dialog = page.getByRole('region', { name: 'Make copy with new pose', exact: true });
	await expect(
		dialog.locator('#creation-start').getByText('Practice pose', { exact: true })
	).toBeVisible();
	await expect(
		dialog.getByRole('textbox', { name: 'State name (optional)', exact: true })
	).toHaveAttribute('placeholder', 'Practice pose copy');
	await dialog.getByRole('button', { name: 'Connect PixelLab', exact: true }).click();
	await page.evaluate(async (id) => {
		const studioPath = '/src/studio/state.svelte.ts';
		const studio = (await import(studioPath)) as typeof import('../../src/studio/state.svelte.ts');
		await studio.saveIdentity(studio.doc.id, { moveId: id }, 'Updated pose');
	}, original.id);
	await page.getByLabel('Paste your Secret API key').fill('test-only-pose-variant-key');
	await page.getByRole('button', { name: 'Connect', exact: true }).click();
	const generate = dialog.getByRole('button', { name: 'Generate state', exact: true });
	await expect(
		dialog.locator('#creation-start').getByText('Updated pose', { exact: true })
	).toBeVisible();
	await expect(
		page.getByRole('button', { name: 'Back to Updated pose', exact: true })
	).toBeVisible();
	await expect(generate).toBeDisabled();
	await dialog.getByRole('button', { name: 'Reload source', exact: true }).click();
	await expect(generate).toBeEnabled();
	await expect(dialog).toContainText(/gens/);
	expect(requests).toHaveLength(0);
	await generate.click();
	const pending = page.getByRole('button', { name: 'Practice pose copy Ready to review' });
	await expect(pending).toBeVisible();
	await pending.click();
	const review = page.getByRole('dialog', { name: 'Practice pose copy', exact: true });
	await review.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(
		page.getByRole('button', { name: 'More actions for Practice pose copy', exact: true })
	).toBeVisible();
	expect(requests[0].description).toMatch(/^Redraw this pose/);
	expect(original.hashes).not.toEqual(original.standingHashes);
	expect(original.directions).toEqual(['south', 'east', 'north']);
	const submittedHashes = await Promise.all(
		requests.flatMap(({ edit_images }) =>
			edit_images.map(async ({ image }) =>
				cellHash(await decodePngBytes(base64ToBytes(image.base64)))
			)
		)
	);
	expect(submittedHashes).toEqual(original.hashes);
	expect(
		await page.evaluate(async (id) => {
			const studioPath = '/src/studio/state.svelte.ts';
			const sourcePath = '/src/studio/stateGenerationSource.ts';
			const studio = (await import(
				studioPath
			)) as typeof import('../../src/studio/state.svelte.ts');
			const { stateGenerationSource } = (await import(
				sourcePath
			)) as typeof import('../../src/studio/stateGenerationSource.ts');
			return stateGenerationSource(studio.store.project!, { clip: id, frame: 0 })!.version;
		}, original.id)
	).toBe(original.version);
});

test('targeted move replacement names mirrored effects without offering a separate redraw', async ({
	page
}, info) => {
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page, true);
	// Walk remembers the pose it was generated from, so a redraw starts there by default.
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		const p = s.store.project,
			rest = p.manifest.rig.rest.east;
		const animations = p.manifest.rig.animations.map(
			(clip: { id: string; sources?: { east?: object } }) =>
				clip.id === 'walk'
					? {
							...clip,
							sources: {
								...clip.sources,
								east: {
									...clip.sources?.east,
									reference: p.manifest.items.find(
										(item: { id: string }) => item.id === p.manifest.rig.baseItem
									).layers[0].cells.walk.east[3],
									referenceKeypoints: rest.keypoints
								}
							}
						}
					: clip
		);
		s.store.project = { ...p, manifest: { ...p.manifest, rig: { ...p.manifest.rig, animations } } };
	});
	// Another move of this character is running: Redraw still opens its own form, not that move's progress.
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.moving.spec = { id: 'run' };
		s.moving.projectId = s.doc.id;
		s.moving.progress = { done: 1, total: 8 };
	});
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await openClipTool(page, /^Redraw/);
	const redraw = creationPanel(page, 'Redraw Walk');
	// Walk was made from a ready-made action, so its redraw repeats that until it is turned into a description.
	await redraw.getByRole('button', { name: 'Use as custom action', exact: true }).click();
	await expect(
		redraw.getByRole('textbox', { name: 'Describe the replacement', exact: true })
	).toBeVisible();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.moving.spec = null;
		s.moving.projectId = '';
		s.moving.progress = null;
	});
	// A redraw starts from its original frame, and Standing stays a real choice away from it.
	const start = redraw.getByRole('radiogroup', { name: 'Starting pose', exact: true });
	await expect(start.getByRole('radio', { checked: true })).toHaveAccessibleName(
		'Original starting frame'
	);
	const bar = page.locator('.source-bar');
	await expect(bar).toContainText('Original starting frame');
	await bar.getByRole('button', { name: 'Face east' }).click();
	const stagePixels = () =>
		page
			.locator('.world-actors')
			.first()
			.evaluate((node: HTMLCanvasElement) => node.toDataURL());
	const original = await stagePixels();
	await start.getByRole('radio', { name: 'Standing', exact: true }).click();
	await expect(start.getByRole('radio', { checked: true })).toHaveAccessibleName('Standing');
	await expect(bar).toContainText('Standing');
	await expect.poll(async () => (await stagePixels()) !== original).toBe(true);
	const directions = page.getByRole('group', { name: 'Directions to redraw' });
	await expect(directions.getByRole('button', { name: /West direction/ })).toHaveCount(0);
	await expect(directions).toHaveAccessibleDescription(/Mirrored views also change: West/);
	await directions.getByRole('button', { name: 'East direction', exact: true }).click();
	await expect(directions).not.toHaveAccessibleDescription(/Mirrored views also change/);

	// A copy keeps its original starting frame, so its description suggests no State to replace it.
	// Back returns to Walk's window, which the copy is made from the move list beside.
	await page.getByRole('button', { name: 'Back to Walk', exact: true }).click();
	await expect(redraw).toHaveCount(0);
	const clipWindow = page.locator('dialog.clip-window[open]');
	await clipWindow.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(clipWindow).toHaveCount(0);
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Make copy with new motion…', exact: true }).click();
	const copy = creationPanel(page, 'Make copy with new motion');
	const copyStart = copy.getByRole('radiogroup', { name: 'Starting pose', exact: true });
	await expect(copyStart.getByRole('radio', { checked: true })).toHaveAccessibleName(
		'Original starting frame'
	);
	const motion = copy.getByRole('textbox', { name: 'Describe the motion', exact: true });
	await motion.fill('Start seated, then wave one hand.');
	await expect(motion).not.toHaveAccessibleDescription(/opening pose/);
	await expect(copy.getByRole('button', { name: /^Start from / })).toHaveCount(0);
});

async function openFrameReplacement(details: Locator) {
	await expect(details).toBeVisible();
	await openItemSection(details, 'Quality');
}

test('stage makes all missing item views while explicit repair stays on the current view', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (r) => {
		if (r.request().method() === 'GET' && new URL(r.request().url()).pathname.endsWith('/balance'))
			await r.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 1 }
				}
			});
		else {
			// New move reads the linked character for free to learn which ready-made actions fit it.
			if (!(r.request().method() === 'GET' && /\/v2\/characters\/[^/]+$/.test(r.request().url())))
				posts.push(r.request().method());
			await r.abort();
		}
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const fixture = await targetedRepairFixture(page, true);
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		const p = s.store.project,
			item = p.manifest.items.find((it: { id: string }) => it.id === id);
		// Both extra views have body frames and clip joints. One lacks the item design, the other lacks rest joints.
		const rig = p.manifest.rig,
			body = p.manifest.items.find((it: { id: string }) => it.id === rig.baseItem),
			walk = rig.animations.find((a: { id: string }) => a.id === 'walk');
		for (const dir of ['north-east', 'south-east']) {
			rig.directions.push({ id: dir });
			body.layers[0].cells.walk[dir] = [...body.layers[0].cells.walk.south];
			walk.sources[dir] = { ...walk.sources.south };
			rig.rest[dir] = { ...rig.rest.south };
		}
		item.dressed['south-east'] = item.dressed.south;
		delete rig.rest['south-east'].keypoints;
		for (const layer of item.layers) {
			delete layer.cells.walk.south;
			delete layer.cells.walk.east;
			delete layer.cells.walk.west;
		}
		item.coverage = item.coverage.filter((key: string) => !/^walk\/(south|east|west)\//.test(key));
		// Every other item already has the new view, so only this one tests a shown view the offer leaves out.
		for (const other of p.manifest.items) {
			if (other.id === id || other.id === rig.baseItem) continue;
			for (const layer of other.layers)
				if (layer.cells?.walk?.south) layer.cells.walk['south-east'] = [...layer.cells.walk.south];
			other.coverage?.push(
				...other.coverage
					.filter((key: string) => key.startsWith('walk/south/'))
					.map((key: string) => key.replace('walk/south/', 'walk/south-east/'))
			);
		}
		s.store.project = {
			...p,
			manifest: {
				...p.manifest,
				items: p.manifest.items.map((it: { id: string }) => (it.id === id ? { ...item } : it))
			}
		};
		const dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath),
			rec = await db.get('projects', s.doc.id);
		rec.manifest = s.store.project.manifest;
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
		s.ui.anim = 'walk';
		s.ui.dir = 'west';
		s.ui.all = false;
		s.pick(id);
		const original = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (key === 'studio-move') throw new Error('Scoped repair stopped before paid work');
			return original.call(this, value, key);
		};
	}, fixture.itemId);
	await inspectStage(page);
	const stageNote = page.locator('.stage-note');
	// The extra view on stage has no rest joints: since items redraw from their registered rest design, the one offer
	// reuses the design on the other missing views and redraws this one, so nothing is left for Make it again.
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.ui.dir = 'south-east';
	});
	const both = stageNote.getByRole('button', {
		name: /^Reuse the design and Redraw on this move \(reuse unavailable\)/
	});
	await expect(both).toContainText('~16 gens');
	await expect(stageNote.getByRole('button', { name: /^Make it again/ })).toHaveCount(0);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.ui.dir = 'west';
	});
	await expect(stageNote.getByRole('button', { name: /^Make it again/ })).toHaveCount(0);
	const make = stageNote.getByRole('button', {
		name: /(?:Reuse the design|Redraw on this move|Find joints, then reuse)/
	});
	await expect(make).toContainText('~16 gens');
	await expect(make).not.toContainText('…');
	await expect(make.locator('[data-surface-chevron]')).toHaveCount(0);
	await make.click();
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab' });
	await expect(
		connect.getByRole('button', { name: 'Connect', exact: true })
	).toHaveAccessibleDescription(
		`Connecting starts generation for ${fixture.itemName} · Walk. Estimated 16 gens`
	);
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('synthetic-partial-repair-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	// Item fitting is titled by its move; the south-east redraw waits in the queue behind the reused views.
	let sheet = page.getByRole('dialog', { name: 'Adding items to Walk', exact: true });
	await expect(sheet).toContainText('Scoped repair stopped before paid work');
	await expect(sheet).toContainText('Queued next: Walk · Steel longsword · South-east.');
	const poseScope = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		return s.moving.spec;
	});
	expect(poseScope).toMatchObject({ id: 'walk', dirs: ['south', 'east'], items: [fixture.itemId] });
	expect(poseScope.replace).toBeUndefined();
	expect(poseScope.itemMethod).toBeUndefined();
	// The stopped repair's footer Discard leaves it, as Cancel did.
	await sheet.getByRole('button', { name: 'Discard', exact: true }).click();
	await expect(sheet).toBeHidden();
	await openFrameReplacement(await selectedItemDetails(page));
	const repair = page.getByRole('button', { name: /^Repair \S+ view/ });
	const redraw = page.getByRole('button', { name: /^Redraw \S+ view/ });
	const simulateRepairPlan = (tier: number) =>
		page.evaluate(async (tier) => {
			const appPath = '/src/lib/app.svelte.ts',
				queuePath = '/src/lib/pixellab/queue.ts';
			const { app } = await import(appPath),
				{ queue } = await import(queuePath);
			const balance = {
				...app.balance,
				subscription: { ...app.balance.subscription, plan: `Tier ${tier}`, status: 'active' }
			};
			app.balance = balance;
			queue.setBalance(balance, queue.key);
		}, tier);
	const expectRepairTiers = async (
		tierOneGens: number,
		tierTwoGens: number,
		redrawGens: number
	) => {
		await simulateRepairPlan(0);
		await expect(repair).toBeDisabled();
		// Redraw uses the Pro image edit, which Trial accounts may run.
		await expect(redraw).toBeEnabled();
		await expect(redraw).toContainText(`~${redrawGens} gens`);
		await expect(repair).toHaveAttribute('aria-describedby', /(^| )item-repair-tier( |$)/);
		await expect(page.locator('#item-repair-tier')).toContainText('Tier 1 required');
		for (const [tier, gens] of [
			[1, tierOneGens],
			[2, tierTwoGens]
		]) {
			await simulateRepairPlan(tier);
			await expect(repair).toBeEnabled();
			await expect(redraw).toBeEnabled();
			await expect(redraw).toContainText(`~${redrawGens} gens`);
			await expect(repair).toContainText(`~${gens} gens`);
			await expect(page.locator('#item-repair-tier')).toHaveCount(0);
			const requests = page.getByText('3 PixelLab requests.', {
				exact: false
			});
			if (gens === 30) await expect(requests).toBeVisible();
			else await expect(requests).toHaveCount(0);
		}
	};
	await expectRepairTiers(10, 10, 10);
	await oversizedItemFixture(page, fixture.itemId);
	await openFrameReplacement(page.locator('dialog.item-detail[open]'));
	await expectRepairTiers(30, 15, 15);
	await repair.click();
	sheet = page.getByRole('dialog', { name: 'Repair item frames', exact: true });
	await expect(sheet).toContainText('Scoped repair stopped before paid work');
	const gridScope = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		return s.moving.spec;
	});
	expect(gridScope).toMatchObject({
		id: 'walk',
		dirs: ['east'],
		items: [fixture.itemId],
		itemMethod: 'grid'
	});
	expect(gridScope.replace).toBeUndefined();
	expect(posts).toEqual([]);
});

test('a repair whose later batch fails offers its finished repairs for free and keeps the rest', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	const outputs = new Map<string, Record<string, unknown>>();
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					subscription: {
						plan: 'Tier 1',
						type: 'generations',
						status: 'active',
						generations: 100,
						total: 100
					},
					credits: { type: 'usd', usd: 0 }
				}
			});
		if (request.method() === 'POST') {
			posts.push(path);
			// The second batch is refused, so only the first, paid batch comes back.
			if (path === '/v2/inpaint-v3' && posts.length === 1) {
				const id = 'offline-partial-repair-1';
				outputs.set(id, { image: request.postDataJSON().inpainting_image.image });
				return route.fulfill({ status: 202, json: { background_job_id: id } });
			}
			return route.fulfill({ status: 422, json: { detail: 'Synthetic batch refusal' } });
		}
		const id = path.split('/').at(-1)!;
		if (outputs.has(id))
			return route.fulfill({
				json: {
					id,
					status: 'completed',
					created_at: '',
					usage: { type: 'generations', generations: 10 },
					last_response: outputs.get(id)
				}
			});
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-partial-repair-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const { itemId } = await targetedRepairFixture(page);
	// Sixteen walk frames need two Tier 1 grids (fifteen frames and one), so a later batch exists to fail.
	await page.evaluate(async (id) => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts';
		const state = await import(statePath),
			db = await import(dbPath);
		const rec = await db.get('projects', state.doc.id),
			m = rec.manifest,
			walk = m.rig.animations.find((a: { id: string }) => a.id === 'walk'),
			count = walk.cells;
		walk.cells = count * 2;
		walk.frames = [
			...walk.frames,
			...walk.frames.map((f: { cell: number }) => ({ ...f, cell: f.cell + count }))
		];
		for (const source of Object.values(walk.sources ?? {}) as { keypoints?: unknown[] }[])
			if (source.keypoints) source.keypoints = [...source.keypoints, ...source.keypoints];
		for (const item of m.items) {
			for (const layer of item.layers)
				for (const [dir, row] of Object.entries(layer.cells?.walk ?? {}) as [string, unknown[]][])
					layer.cells.walk[dir] = [...row, ...row];
			for (const [dir, row] of Object.entries(item.baseCut?.walk ?? {}) as [string, unknown[]][])
				item.baseCut.walk[dir] = [...row, ...row];
			if (item.coverage)
				item.coverage = [
					...item.coverage,
					...item.coverage
						.filter((key: string) => key.startsWith('walk/'))
						.map((key: string) => {
							const [anim, dir, index] = key.split('/');
							return `${anim}/${dir}/${Number(index) + count}`;
						})
				];
			if (item.qa?.cells)
				for (const [key, cell] of Object.entries(item.qa.cells)) {
					const [anim, dir, index] = key.split('/');
					if (anim === 'walk') item.qa.cells[`walk/${dir}/${Number(index) + count}`] = cell;
				}
		}
		const sword = m.items.find((it: { id: string }) => it.id === id);
		sword.slot = 'torso_inner';
		sword.layers = sword.layers.slice(0, 1);
		await db.put('projects', state.doc.id, rec);
		await state.openProject(state.doc.id);
	}, itemId);
	const saved = () =>
		page.evaluate(async (id) => {
			const statePath = '/src/studio/state.svelte.ts',
				dbPath = '/src/lib/store/db.ts';
			const state = await import(statePath),
				db = await import(dbPath);
			const rec = await db.get('projects', state.doc.id);
			const item = rec.manifest.items.find((it: { id: string }) => it.id === id);
			return {
				west: item.layers[0].cells.walk.west as string[],
				east: item.layers[0].cells.walk.east as string[],
				provenance: item.provenance.length as number
			};
		}, itemId);
	const before = await saved();
	expect(before.west).toHaveLength(16);
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		state.ui.anim = 'walk';
		state.ui.dir = 'west';
		state.ui.all = false;
		state.pick(id);
	}, itemId);
	await openFrameReplacement(await selectedItemDetails(page));
	await page.getByRole('button', { name: /^Repair \S+ view/ }).click();
	const review = page.getByRole('dialog', { name: 'Review item repair' });
	// The note names what is kept and why the later batch stopped.
	const stoppedNote = review.getByText(
		'A later batch stopped, so 1 frame keeps its current art (16). Nothing more was bought.'
	);
	await expect(stoppedNote).toBeVisible();
	await expect(stoppedNote).toContainText('did not finish (failed). It was not sent again.');
	const useFinished = review.getByRole('button', { name: 'Use finished repairs', exact: true });
	await expect(useFinished).toBeEnabled();
	await expect(review.getByRole('button', { name: 'Keep current', exact: true })).toBeEnabled();
	// Nothing was saved while the review waits, and the refused batch was not sent again.
	expect(await saved()).toEqual(before);
	expect(posts).toEqual(['/v2/inpaint-v3', '/v2/inpaint-v3']);
	await useFinished.click();
	await page.getByRole('button', { name: 'Close', exact: true }).click();
	const after = await saved();
	expect(after.east).toEqual(before.east);
	expect(after.west).toHaveLength(16);
	expect(after.west[15]).toBe(before.west[15]);
	expect(after.west.slice(0, 15)).not.toEqual(before.west.slice(0, 15));
	expect(after.provenance).toBe(before.provenance + 1);
	expect(posts).toEqual(['/v2/inpaint-v3', '/v2/inpaint-v3']);
});

test('paid item repair review survives reload and both decisions send no extra request', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	const outputs = new Map<string, Record<string, unknown>>();
	let plan = 'Tier 1';
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					subscription: {
						plan,
						type: 'generations',
						status: plan === 'Free' ? 'trial' : 'active',
						generations: 100,
						total: 100
					},
					credits: { type: 'usd', usd: 0 }
				}
			});
		if (request.method() === 'POST') {
			posts.push(path);
			if (path === '/v2/inpaint-v3') {
				const id = `offline-repair-review-${posts.length}`;
				outputs.set(id, { image: request.postDataJSON().inpainting_image.image });
				return route.fulfill({ status: 202, json: { background_job_id: id } });
			}
			if (path === '/v2/edit-images-v2') {
				const id = `offline-redraw-review-${posts.length}`;
				outputs.set(id, { images: [request.postDataJSON().edit_images[0].image] });
				return route.fulfill({ status: 202, json: { background_job_id: id } });
			}
		}
		const id = path.split('/').at(-1)!;
		if (outputs.has(id))
			return route.fulfill({
				json: {
					id,
					status: 'completed',
					created_at: '',
					usage: { type: 'generations', generations: 10 },
					last_response: outputs.get(id)
				}
			});
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-repair-review-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const { itemId } = await targetedRepairFixture(page);
	const openRepair = async (action = /^Repair \S+ view/) => {
		await page.evaluate(async (id) => {
			const path = '/src/studio/state.svelte.ts',
				state = await import(path);
			state.ui.anim = 'walk';
			state.ui.dir = 'west';
			state.ui.all = false;
			state.pick(id);
		}, itemId);
		await openFrameReplacement(await selectedItemDetails(page));
		await page.getByRole('button', { name: action }).click();
	};
	const saved = () =>
		page.evaluate(async (id) => {
			const statePath = '/src/studio/state.svelte.ts',
				dbPath = '/src/lib/store/db.ts';
			const state = await import(statePath),
				db = await import(dbPath);
			const rec = await db.get('projects', state.doc.id);
			const item = rec.manifest.items.find((it: { id: string }) => it.id === id);
			return {
				west: item.layers[0].cells.walk.west,
				east: item.layers[0].cells.walk.east,
				provenance: item.provenance.length
			};
		}, itemId);
	await page.evaluate(async (id) => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts';
		const state = await import(statePath),
			db = await import(dbPath);
		const rec = await db.get('projects', state.doc.id),
			manifest = rec.manifest;
		const item = manifest.items.find((it: { id: string }) => it.id === id);
		item.slot = 'torso_inner';
		item.layers = item.layers.slice(0, 1);
		await db.put('projects', state.doc.id, rec);
		await state.openProject(state.doc.id);
	}, itemId);
	const before = await saved();
	await openRepair();
	const review = page.getByRole('dialog', { name: 'Review item repair' });
	await expect(review.getByRole('img', { name: 'Repaired frame 1', exact: true })).toBeVisible();
	await expect(review.getByRole('img', { name: 'Current frame 1', exact: true })).toBeVisible();
	expect(await saved()).toEqual(before);
	await review.getByRole('button', { name: 'Close', exact: true }).click();
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: /Review item repair/ }).click();
	await review.getByRole('button', { name: 'Keep current', exact: true }).click();
	await page.getByRole('button', { name: 'Close', exact: true }).click();
	expect(await saved()).toEqual(before);
	expect(posts).toEqual(['/v2/inpaint-v3']);
	await openRepair();
	await review.getByRole('button', { name: 'Use repaired frames', exact: true }).click();
	await page.getByRole('button', { name: 'Close', exact: true }).click();
	const after = await saved();
	expect(after.east).toEqual(before.east);
	expect(after.west).not.toEqual(before.west);
	expect(after.provenance).toBe(before.provenance + 1);
	expect(posts).toEqual(['/v2/inpaint-v3', '/v2/inpaint-v3']);
	plan = 'Free';
	await reloadStudio(page);
	await page.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (key === 'studio-move' && value.status === 'review')
				throw new Error('Synthetic review write failure');
			return put.call(this, value, key);
		};
	});
	await openRepair(/^Redraw \S+ view/);
	const redrawReview = page.getByRole('dialog', { name: 'Review item redraw' });
	await expect(
		redrawReview.getByRole('img', { name: 'Redrawn frame 1', exact: true })
	).toBeVisible();
	await expect(redrawReview).toContainText('its review could not be saved');
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: /Failed: tap for details/ }).click();
	await page.getByRole('button', { name: 'Use saved frames', exact: true }).click();
	await expect(
		redrawReview.getByRole('img', { name: 'Redrawn frame 1', exact: true })
	).toBeVisible();
	expect(await saved()).toEqual(after);
	await redrawReview.getByRole('button', { name: 'Use redrawn frames', exact: true }).click();
	await page.getByRole('button', { name: 'Close', exact: true }).click();
	expect(await saved()).toMatchObject({ east: before.east, provenance: after.provenance + 1 });
	expect(posts).toEqual(['/v2/inpaint-v3', '/v2/inpaint-v3', '/v2/edit-images-v2']);
});

const lookTileId = (tile: Locator) =>
	tile.evaluate((button) => button.closest<HTMLElement>('[data-tile]')!.dataset.tile!);

async function tryOnStageShowsColor(page: Page, color: number[]) {
	return !!(await tryOnPoint(page, color));
}

function tryOnPoint(page: Page, color: number[]) {
	return page
		.locator('.experience-stage .world-actors')
		.evaluate((canvas: HTMLCanvasElement, [r, g, b, a]) => {
			const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
			for (let i = 0; i < data.length; i += 4)
				if (data[i] === r && data[i + 1] === g && data[i + 2] === b && data[i + 3] === a) {
					const rect = canvas.getBoundingClientRect();
					return {
						x: rect.left + ((((i / 4) % canvas.width) + 0.5) * rect.width) / canvas.width,
						y: rect.top + ((Math.floor(i / 4 / canvas.width) + 0.5) * rect.height) / canvas.height
					};
				}
			return null;
		}, color);
}

/**
 * A Standing character in Jeans and a hat with Try on open, and a PixelLab mock that bills one Inpaint V3 request
 * whose six looks dedupe to three. `api` sets the plan and completes the job; `posts` records every POST.
 */
async function tryOnLooksFixture(page: Page, context: BrowserContext, held = false) {
	const { manifest, images, jeans } = await sheetCharacter();
	const [body, original] = manifest.items;
	const size = 64;
	const atFixtureSize = (image: Img) => {
		const out = makeImg(size, size);
		for (let y = 0; y < size; y++)
			for (let x = 0; x < size; x++) {
				const p =
					(Math.floor((y * image.h) / size) * image.w + Math.floor((x * image.w) / size)) * 4;
				out.data.set(image.data.subarray(p, p + 4), (y * size + x) * 4);
			}
		return out;
	};
	const source = atFixtureSize(images.get(body.layers[0].cells!.default.south![0]!)!);
	const sourceHash = await cellHash(source);
	const trousers = atFixtureSize(jeans('south', 0));
	manifest.name = 'Standing draft fixture';
	manifest.rig.cell = { w: size, h: size };
	manifest.rig.pivot = { x: 32, y: 60 };
	manifest.rig.directions = [{ id: 'south' }];
	manifest.rig.animations = [manifest.rig.animations[0]];
	// Seated as high as allowed, so the look still shows above the Griffin, which faces the viewer in front of its rider.
	manifest.rig.mountSeatOffsets = { south: { x: 0, y: -32 } };
	const { LABELS } = await import('../../src/lib/rig/poses.ts');
	const joints: [number, number][] = [
		[46, 13],
		[46, 21],
		[34, 24],
		[34, 35],
		[34, 45],
		[58, 24],
		[58, 35],
		[58, 45],
		[41, 48],
		[41, 65],
		[41, 81],
		[51, 48],
		[51, 65],
		[51, 81],
		[44, 12],
		[48, 12],
		[41, 14],
		[51, 14]
	];
	manifest.rig.rest = {
		south: {
			image: sourceHash,
			keypoints: LABELS.map((label, index) => ({
				label,
				x: joints[index][0] / FRAME,
				y: joints[index][1] / FRAME
			}))
		}
	};
	body.layers[0].cells = { default: { south: [sourceHash] } };
	manifest.rig.baseHash = body.baseHash = await baseHashOf(manifest.rig, {
		'default/south/0': sourceHash
	});
	const originalHash = await cellHash(trousers);
	original.baseHash = body.baseHash;
	original.layers[0].cells = { default: { south: [originalHash] } };
	original.coverage = ['default/south/0'];
	delete original.dressed;
	const equipmentColor = [207, 11, 239, 255];
	const hat = makeImg(size, size);
	for (let y = 10; y < 16; y++)
		for (let x = 29; x < 35; x++) hat.data.set(equipmentColor, (y * size + x) * 4);
	const hatHash = await cellHash(hat);
	const { SLOTS } = await import('../../src/lib/items/slots.ts');
	manifest.slots.push(SLOTS.find((slot) => slot.id === 'head')!);
	manifest.items.push({
		...original,
		id: 'fixture-hat',
		name: 'Fixture hat',
		slot: 'head',
		layers: [{ id: 'main', role: 'fg', z: 30, cells: { default: { south: [hatHash] } } }]
	});
	const archive = await zip(
		await projectEntries({
			manifest,
			images: new Map([
				[sourceHash, source],
				[originalHash, trousers],
				[hatHash, hat]
			])
		})
	);
	const rust = [205, 46, 62, 255];
	const blue = [47, 78, 201, 255];
	const olive = [118, 138, 42, 255];
	const api = { plan: 'Tier 1', batchComplete: false };
	const posts: string[] = [];
	const jobId = 'offline-item-drafts';
	let responseImage: { type: string; base64: string } | undefined;
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		if (request.method() === 'GET' && path === '/v2/balance')
			return route.fulfill({
				json: {
					subscription: {
						plan: api.plan,
						type: 'generations',
						status: 'active',
						generations: 100,
						total: 100
					},
					credits: { type: 'usd', usd: 0 }
				}
			});
		if (request.method() === 'POST') {
			posts.push(path);
			if (path !== '/v2/inpaint-v3' || posts.length !== 1) return route.abort();
			const { inpainting_image, mask_image } = request.postDataJSON() as InpaintV3;
			const [sheet, mask] = await Promise.all(
				[inpainting_image, mask_image].map(({ image }) =>
					decodePngBytes(base64ToBytes(image.base64))
				)
			);
			const cellSize = held ? 96 : size;
			const cols = sheet.w / cellSize;
			if (held) {
				expect(cols % 1).toBe(0);
				expect(sheet.h % cellSize).toBe(0);
			} else expect([sheet.w, sheet.h, mask.w, mask.h]).toEqual([192, 128, 192, 128]);
			// Empty cells and repeated designs should never become extra drafts.
			for (const [index, color] of [rust, null, blue, rust, olive, blue].entries()) {
				if (!color) continue;
				const dx = (index % cols) * cellSize;
				const dy = Math.floor(index / cols) * cellSize;
				if (dy + cellSize > sheet.h) break;
				if (held) {
					let wristY = -1;
					let wristX = -1;
					for (let y = 0; y < cellSize; y++)
						for (let x = 0; x < cellSize; x++) {
							const p = ((dy + y) * sheet.w + dx + x) * 4;
							if (HAND_MARK.every((channel, i) => sheet.data[p + i] === channel)) {
								sheet.data.set(color, p);
								wristX = x;
								wristY = y;
							}
						}
					expect(wristY).toBeGreaterThan(0);
					for (let y = wristY - 2; y <= wristY; y++)
						for (let x = 8; x <= wristX; x++) {
							const p = ((dy + y) * sheet.w + dx + x) * 4;
							if (mask.data[p] === 255) sheet.data.set(color, p);
						}
					continue;
				}
				for (let y = 0; y < size; y++)
					for (let x = 0; x < size; x++) {
						const p = ((dy + y) * sheet.w + dx + x) * 4;
						if (mask.data[p] === 255 && trousers.data[(y * size + x) * 4 + 3])
							sheet.data.set(color, p);
					}
			}
			responseImage = {
				type: 'base64',
				base64: Buffer.from(await encodePngBytes(sheet)).toString('base64')
			};
			return route.fulfill({ status: 202, json: { background_job_id: jobId } });
		}
		if (path === `/v2/background-jobs/${jobId}`)
			return route.fulfill({
				json: {
					id: jobId,
					status: api.batchComplete ? 'completed' : 'processing',
					created_at: '',
					usage: { type: 'generations', generations: 10 },
					last_response: api.batchComplete ? { image: responseImage } : { progress: 0.42 }
				}
			});
		return route.abort();
	});
	await page.addInitScript(
		(done) => {
			localStorage.setItem('pixeldoll.agentKey', 'off');
			localStorage.setItem('pixeldoll.visited', '1');
			if (!sessionStorage.getItem('shop-tip-test')) {
				localStorage.setItem('pixeldoll.tips', JSON.stringify(done));
				sessionStorage.setItem('shop-tip-test', '1');
			}
		},
		(await import('../../src/studio/tips/ids.ts')).TIP_IDS.filter((id) => id !== 'add-drafts')
	);
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await page.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'standing.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(archive)
	});
	await page.getByRole('img', { name: 'Character import preview', exact: true }).waitFor();
	await page
		.getByRole('dialog', { name: 'Import from file', exact: true })
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	await expect(page.locator('.project-btn')).toContainText(manifest.name);
	await equipmentGroup(page, 'Legs');
	await section(page, 'Legs').locator('button[data-tile="jeans"]').click();
	await equipmentGroup(page, 'Head');
	await section(page, 'Head').locator('button[data-tile="fixture-hat"]').click();
	const shop = page.getByRole('tab', { name: 'Try on', exact: true });
	const equipped = page.getByRole('tab', { name: 'Equipped', exact: true });
	const railOverview = page.locator('[data-rail-equipped]');
	await expect(equipped).toHaveAttribute('aria-selected', 'true');
	await expect(railOverview).toHaveAccessibleName('Equipped');
	await expect(railOverview).toHaveAttribute('data-filled');
	await expect(railOverview.locator('.bu-rail-dot')).toHaveCSS('opacity', '0.9');
	const overview = page.getByRole('tabpanel', { name: 'Equipped', exact: true });
	const equippedGrid = overview.getByRole('grid', { name: 'Equipped', exact: true });
	const { height: equippedHeight } = (await equippedGrid.boundingBox())!;
	const equippedPanelBox = (await overview.boundingBox())!;
	const firstSlotBox = (await equippedGrid.getByRole('button').first().boundingBox())!;
	await shop.click();
	await expect(shop).toHaveAttribute('aria-selected', 'true');
	const tryOnPanel = page.getByRole('tabpanel', { name: 'Try on', exact: true });
	await expect(tryOnPanel.getByRole('grid', { name: 'Equipped', exact: true })).toHaveCount(0);
	expect((await tryOnPanel.boundingBox())!.height).toBeGreaterThanOrEqual(equippedHeight);
	const playback = page.getByRole('toolbar', { name: 'Preview controls', exact: true });
	await expect(playback).toBeVisible();
	const showEquipped = playback.getByRole('button', {
		name: 'Back to equipped outfit',
		exact: true
	});
	const equippedItems = playback.getByRole('button', { name: 'Show equipped items', exact: true });
	await expect(showEquipped).toHaveCount(0);
	await expect(railOverview).toHaveAccessibleName('Try on');
	await expect(railOverview).not.toHaveAttribute('data-filled');
	await expect(page.locator('.equipment-modes [role="tab"]')).toHaveCount(5);
	const batchName = 'Tailored trousers';
	const batch = page
		.getByRole('button', { name: batchName, exact: true })
		.and(page.locator('[data-item-draft-case]'));
	const tryOnHeader = page.locator('[data-try-on-header]');
	const tryOnMore = tryOnHeader.getByRole('button', {
		name: 'More actions for Try on',
		exact: true
	});
	const tryOnMenu = page.getByRole('menu', { name: 'Actions for Try on', exact: true });
	const newLooks = tryOnHeader.getByRole('button', { name: 'New try on', exact: true });
	const backToTryOn = page.getByRole('button', { name: 'Back to Try on', exact: true });
	const looksTitle = page.getByRole('heading', { name: 'New try on', exact: true });
	const newLooksTile = page.locator('[data-trail="shop.newDrafts"]');
	const randomLook = tryOnMenu.getByRole('menuitem', { name: 'Try a random look', exact: true });
	const randomLookAndColors = tryOnMenu.getByRole('menuitem', {
		name: 'Try a random look and colors',
		exact: true
	});
	const takeOffLook = tryOnMenu.getByRole('menuitem', { name: 'Take off', exact: true });
	const openLookMenu = async () => {
		if (await tryOnMenu.isVisible()) return;
		await shop.hover();
		await tryOnMore.click();
	};
	const chooseLookAction = async (action: Locator) => {
		await openLookMenu();
		await action.click();
	};
	const expectTakeOffDisabled = async () => {
		await openLookMenu();
		await expect(takeOffLook).toBeDisabled();
		await page.keyboard.press('Escape');
	};
	const saved = section(page, 'Legs').locator('button[data-tile]').filter({ hasText: batchName });
	const form = creationPanel(page, 'New try on');
	const tierNotice = form.getByText('PixelLab Tier 2 required', { exact: true });
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	const review = page
		.getByRole('region', { name: batchName, exact: true })
		.and(page.locator('[data-item-draft-panel]'));
	const drafts = review.getByRole('group', { name: 'Looks', exact: true });
	const candidate = (index: number) =>
		drafts.getByRole('button', { name: new RegExp(`^${batchName} ${index}\\b`) });
	const first = candidate(1);
	const second = candidate(3);
	const third = candidate(5);
	const firstName = `${batchName} 1`;
	const uncheckedName = `${batchName} 3`;
	const addToWardrobe = review.getByRole('button', { name: 'Keep', exact: true });
	const groupTitle = review.getByRole('heading', { name: batchName, exact: true });
	const selectedLook = drafts.locator(
		'button[aria-pressed="true"]:not(.baseline-equipped, .baseline-empty)'
	);
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	const trash = settings.getByRole('region', { name: 'Trash', exact: true });
	const restoreRow = (name: string) =>
		trash.getByRole('button', { name: `Restore ${name}`, exact: true });
	const trashAction = page
		.getByRole('menu')
		.getByRole('menuitem', { name: 'Move to Trash…', exact: true });
	async function moveToTrash(name: string) {
		await trashAction.click();
		const dialog = page.getByRole('alertdialog', { name: `Move ${name} to Trash?`, exact: true });
		await dialog.getByRole('button', { name: 'Move to Trash', exact: true }).click();
		await expect(dialog).toHaveCount(0);
	}
	async function openTrash() {
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page
			.locator('#experience-options')
			.getByRole('button', { name: 'Settings…', exact: true })
			.click();
		await settings
			.getByRole('navigation', { name: 'Settings', exact: true })
			.getByRole('button', { name: 'Trash', exact: true })
			.click();
	}
	async function restoreFromTrash(name: string) {
		await restoreRow(name).click();
	}
	const outfit = drafts.getByRole('button', { name: original.name, exact: true });
	const empty = drafts
		.getByRole('button', { name: 'Empty', exact: true })
		.and(page.locator('button'));
	const showsColor = (color: number[]) => tryOnStageShowsColor(page, color);
	return {
		manifest,
		trousers,
		equipmentColor,
		rust,
		blue,
		olive,
		api,
		posts,
		shop,
		equipped,
		railOverview,
		equippedPanelBox,
		firstSlotBox,
		tryOnPanel,
		playback,
		showEquipped,
		equippedItems,
		batchName,
		batch,
		tryOnHeader,
		tryOnMore,
		tryOnMenu,
		newLooks,
		backToTryOn,
		looksTitle,
		newLooksTile,
		randomLook,
		randomLookAndColors,
		takeOffLook,
		openLookMenu,
		chooseLookAction,
		expectTakeOffDisabled,
		saved,
		form,
		tierNotice,
		connect,
		review,
		drafts,
		candidate,
		first,
		second,
		third,
		firstName,
		uncheckedName,
		addToWardrobe,
		groupTitle,
		selectedLook,
		settings,
		trash,
		restoreRow,
		trashAction,
		moveToTrash,
		openTrash,
		restoreFromTrash,
		outfit,
		empty,
		showsColor
	};
}

test('extracting a saved Try on look keeps the original and adds the masked Standing pixels', async ({
	page,
	context
}) => {
	const {
		api,
		posts,
		newLooksTile,
		form,
		batchName,
		connect,
		batch,
		review,
		first,
		firstName,
		rust,
		shop,
		showsColor
	} = await tryOnLooksFixture(page, context);
	api.batchComplete = true;
	await newLooksTile.click();
	await form.getByRole('radio', { name: 'Legs', exact: true }).click();
	const quantity = form.getByRole('slider', { name: 'How many looks?', exact: true });
	await quantity.press('Home');
	await quantity.press('ArrowRight');
	await form.getByRole('textbox', { name: 'Describe the item', exact: true }).fill(batchName);
	await form.getByRole('button', { name: /^Create looks/ }).click();
	await connect.getByLabel('Paste your Secret API key', { exact: true }).fill('fixture-draft-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(batch).toHaveAccessibleDescription('3 looks');
	await batch.click();
	const originalId = await lookTileId(first);
	const lookOptions = review.getByRole('button', {
		name: `More options for ${firstName}`,
		exact: true
	});
	await first.hover();
	const extract = page.getByRole('menuitem', { name: 'Extract item…', exact: true });
	const editor = page.getByRole('dialog', { name: `Extract ${firstName}`, exact: true });
	await lookOptions.click();
	await extract.click();
	await editor.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(lookOptions).toBeFocused();
	await expect(first).toHaveAttribute('aria-pressed', 'false');
	await first.click();
	await expect(first).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => showsColor(rust)).toBe(true);
	await lookOptions.click();
	await extract.click();
	const art = editor.getByRole('application');
	await expect(art).toHaveAccessibleName(/Canvas, 64 by 64 pixels/);
	const point = await editor
		.getByRole('button', { name: 'Item', exact: true })
		.locator('canvas')
		.evaluate((canvas: HTMLCanvasElement, color) => {
			const { width, height } = canvas;
			const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
			for (let i = 0; i < data.length; i += 4) {
				if (color.every((value, channel) => data[i + channel] === value))
					return { x: (i / 4) % width, y: Math.floor(i / 4 / width) };
			}
			throw new Error('The source guide is missing the saved look color');
		}, rust);
	const [left, top, scale] = (await art.getAttribute('data-view'))!.split(',').map(Number);
	await art.click({
		position: { x: left + (point.x + 0.5) * scale, y: top + (point.y + 0.5) * scale }
	});
	const preview = editor.getByRole('button', { name: 'Preview item', exact: true });
	await preview.click();
	await expect(preview).toHaveAttribute('aria-pressed', 'true');
	await editor.getByRole('button', { name: `Add ${firstName}`, exact: true }).click();
	await expect(editor).toHaveCount(0);
	await expect(batch).toHaveAccessibleDescription('3 looks');
	const original = review.locator(`[data-tile="${originalId}"] button.item-tile`);
	await expect(original).toBeVisible();
	await expect(original).toHaveAttribute('aria-pressed', 'false');
	await expect.poll(() => showsColor(rust)).toBe(true);
	await page.getByRole('tab', { name: 'Equipped', exact: true }).click();
	await expect(page.getByRole('button', { name: `Legs: ${firstName}`, exact: true })).toBeVisible();
	await expect.poll(() => showsColor(rust)).toBe(true);
	await reloadStudio(page);
	await expect(page.getByRole('button', { name: `Legs: ${firstName}`, exact: true })).toBeVisible();
	await shop.click();
	await expect(batch).toHaveAccessibleDescription('3 looks');
	expect(posts).toEqual(['/v2/inpaint-v3']);
});

test('a padded Try on prop keeps its outside tip and pivot through extraction and export', async ({
	page,
	context
}) => {
	const {
		api,
		posts,
		form,
		batchName,
		batch,
		connect,
		first,
		firstName,
		newLooksTile,
		review,
		rust,
		shop
	} = await tryOnLooksFixture(page, context, true);
	api.batchComplete = true;
	await newLooksTile.click();
	await form.getByRole('radio', { name: 'Main hand', exact: true }).click();
	await form.getByRole('textbox', { name: 'Describe the item', exact: true }).fill(batchName);
	await form.getByRole('button', { name: /^Create looks/ }).click();
	await connect.getByLabel('Paste your Secret API key', { exact: true }).fill('fixture-draft-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(batch).toBeVisible({ timeout: 12_000 });
	await batch.click();
	const originalId = await lookTileId(first);
	await first.hover();
	await review.getByRole('button', { name: `More options for ${firstName}`, exact: true }).click();
	await page.getByRole('menuitem', { name: 'Extract item…', exact: true }).click();
	const editor = page.getByRole('dialog', { name: `Extract ${firstName}`, exact: true });
	const art = editor.getByRole('application');
	await expect(art).toHaveAccessibleName(/Canvas, 96 by 96 pixels/);
	const tip = await art.evaluate((canvas: HTMLCanvasElement, color) => {
		const { width, height } = canvas;
		const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
		const [left, top, scale, dpr] = canvas.dataset.view!.split(',').map(Number);
		for (let x = 0; x < 16; x++)
			for (let y = 0; y < 96; y++) {
				const px = left + (x + 0.5) * scale;
				const py = top + (y + 0.5) * scale;
				const p = (Math.floor(py) * width + Math.floor(px)) * 4;
				if (color.every((value, channel) => data[p + channel] === value))
					return { x, y, position: { x: px / dpr, y: py / dpr } };
			}
		throw new Error('The guide is missing the prop tip outside the body frame');
	}, rust);
	await art.click({ position: tip.position });
	await editor.getByRole('button', { name: `Add ${firstName}`, exact: true }).click();
	await expect(editor).toHaveCount(0);
	await reloadStudio(page);
	await expect(
		page.getByRole('button', { name: `Main hand: ${firstName}`, exact: true })
	).toBeVisible();
	await shop.click();
	await batch.click();
	await review.locator(`[data-tile="${originalId}"] button.item-tile`).hover();
	await review.getByRole('button', { name: `More options for ${firstName}`, exact: true }).click();
	await expect(page.getByRole('menuitem', { name: 'Extract item…', exact: true })).toBeVisible();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Export', exact: true });
	await sheet.getByRole('radio', { name: /PNG \+ JSON/ }).click();
	await sheet.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		sheet.getByRole('button', { name: /^Download ZIP/ }).click()
	]);
	const { readCharacterZip } = await import('../../src/lib/store/import.ts');
	const bytes = new Uint8Array(readFileSync((await download.path())!));
	const { project } = await readCharacterZip(bytes);
	const item = project.manifest.items.find(({ name }) => name === firstName)!;
	const [front, back] = item.layers;
	expect(front).toMatchObject({ role: 'fg', cell: { w: 96, h: 96 }, pivot: { x: 48, y: 76 } });
	expect(back).toMatchObject({ role: 'bg', cell: front.cell, pivot: front.pivot });
	const pixels = project.images.get(front.cells!.default.south![0]!)!;
	const tipIndex = (tip.y * pixels.w + tip.x) * 4;
	expect([...pixels.data.subarray(tipIndex, tipIndex + 4)]).toEqual(rust);
	const files = await unzip(bytes);
	const exported = JSON.parse(new TextDecoder().decode(files.get('manifest.json')!)) as Manifest;
	const exportedItem = exported.items.find(({ name }) => name === firstName)!;
	const exportedFront = exportedItem.layers.find(({ role }) => role === 'fg')!;
	expect(exportedFront).toMatchObject({ cell: front.cell, pivot: front.pivot });
	const standingSheet = exportedFront.sheets![exported.rig.animations[0].id];
	const png = await decodePngBytes(files.get(standingSheet)!);
	expect([png.w, png.h]).toEqual([96, 96]);
	expect([...png.data.subarray(tipIndex, tipIndex + 4)]).toEqual(rust);
	expect(posts).toEqual(['/v2/inpaint-v3']);
});

test('item drafts share one paid request and saved looks survive backup, adding and reloading', async ({
	browser,
	page,
	context
}) => {
	const {
		manifest,
		trousers,
		equipmentColor,
		rust,
		blue,
		olive,
		api,
		posts,
		shop,
		railOverview,
		equippedPanelBox,
		firstSlotBox,
		tryOnPanel,
		playback,
		showEquipped,
		batchName,
		batch,
		tryOnHeader,
		tryOnMore,
		tryOnMenu,
		newLooks,
		backToTryOn,
		looksTitle,
		newLooksTile,
		randomLook,
		randomLookAndColors,
		takeOffLook,
		openLookMenu,
		chooseLookAction,
		expectTakeOffDisabled,
		saved,
		form,
		tierNotice,
		connect,
		review,
		drafts,
		first,
		second,
		third,
		firstName,
		uncheckedName,
		addToWardrobe,
		groupTitle,
		selectedLook,
		settings,
		openTrash
	} = await tryOnLooksFixture(page, context);
	const shopTip = page.locator('[data-tip]').getByRole('heading', { name: 'Try a few looks' });
	await expect(shopTip).toBeVisible();
	await expect(page.locator('[data-tip]')).toContainText('New try on');
	await expect(page.locator('[data-tip]')).toContainText('variations');
	await expect(newLooksTile).toBeVisible();
	await expect(newLooksTile).toHaveText('New try on');
	await newLooksTile.evaluate((tile) => (tile.style.maxWidth = '5em'));
	await expect(newLooksTile).toHaveText('New');
	await expect(newLooksTile).toHaveAccessibleName('New try on');
	await expect(newLooksTile).toHaveAttribute('title', 'New try on');
	await newLooksTile.evaluate((tile) => tile.style.removeProperty('max-width'));
	await expect(newLooksTile).toHaveText('New try on');
	const tryOnPanelBox = (await tryOnPanel.boundingBox())!;
	const firstLookBox = (await newLooksTile.boundingBox())!;
	expect([firstLookBox.x - tryOnPanelBox.x, firstLookBox.y - tryOnPanelBox.y]).toEqual([
		firstSlotBox.x - equippedPanelBox.x,
		firstSlotBox.y - equippedPanelBox.y
	]);
	await page.getByRole('tab', { name: 'Wardrobe', exact: true }).focus();
	await page.mouse.move(0, 0);
	await expect(newLooks).toHaveCSS('pointer-events', 'none');
	await expect(tryOnMore).toHaveCSS('pointer-events', 'none');
	await expect(tryOnHeader.locator('.bu-section-count')).toHaveCount(0);
	await shop.hover();
	await expect(newLooks).toBeEnabled();
	await expect(newLooks).toHaveCSS('pointer-events', 'auto');
	await tryOnMore.click();
	await expect(randomLook).toBeDisabled();
	await expect(randomLookAndColors).toBeDisabled();
	await expect(takeOffLook).toBeDisabled();
	await page.keyboard.press('Escape');
	async function requestPreviews(rememberedCount: string) {
		if (!(await form.isVisible())) await newLooksTile.click();
		await expect(form).toBeVisible();
		await expect(backToTryOn).toBeVisible();
		await expect(page.getByRole('tab', { name: 'Wardrobe', exact: true })).toBeHidden();
		await expect(tryOnPanel).toBeHidden();
		await expect(playback).toBeHidden();
		await expect(shopTip).toBeHidden();
		const slots = form.getByRole('radiogroup', { name: 'Slot', exact: true });
		if (rememberedCount === '16') {
			await slots.getByRole('radio', { name: 'Head', exact: true }).click();
			await expect(page.locator('.world-stage')).toHaveAccessibleName(/^Head · /);
			await expect.poll(() => tryOnStageShowsColor(page, equipmentColor)).toBe(false);
		}
		const legs = slots.getByRole('radio', { name: 'Legs', exact: true });
		await legs.click();
		await expect(legs).toBeChecked();
		await expect(page.locator('.world-stage')).toHaveAccessibleName(/^Legs · /);
		await expect.poll(() => tryOnStageShowsColor(page, equipmentColor)).toBe(true);
		await expect(legs.locator('[data-icon]')).toBeVisible();
		await expect(railOverview).toBeHidden();
		const looksLink = form.getByRole('link', { name: 'Looks', exact: true });
		await looksLink.click();
		const quantity = form.getByRole('slider', { name: 'How many looks?', exact: true });
		await expect(quantity).toBeInViewport();
		await expect(looksLink).toHaveAttribute('aria-current', 'location');
		await expect(quantity).toHaveAttribute('aria-valuetext', rememberedCount);
		const createLooks = form.getByRole('button', { name: 'Create looks', exact: true });
		await expect(createLooks).toBeInViewport();
		await expect(createLooks).toHaveText(/^Create looks\s*· ~10 gens$/);
		// The model and count stay beside Create while Advanced and the slider are out of view.
		await expect(createLooks).toHaveAccessibleDescription(
			new RegExp(`Inpaint V3 \\(${rememberedCount} looks\\)`)
		);
		await expect(
			form
				.locator('.creation-foot')
				.getByText(`Inpaint V3 (${rememberedCount} looks)`, { exact: true })
		).toBeVisible();
		if (rememberedCount === '16') {
			const previous = page.viewportSize()!;
			await page.setViewportSize({ width: 390, height: 780 });
			await looksLink.click();
			await quantity.focus();
			await quantity.press('Home');
			await page.setViewportSize({ width: 780, height: 390 });
			await expect(quantity).toBeFocused();
			await expect(quantity).toBeInViewport({ ratio: 1 });
			await expect(looksLink).toHaveAttribute('aria-current', 'location');
			await page.setViewportSize(previous);
			await expect(
				form.getByRole('textbox', { name: 'Item name (optional)', exact: true })
			).toBeVisible();
			await quantity.press('End');
			await expect(tierNotice).toBeHidden();
			await quantity.press('Home');
			await expect(quantity).toHaveAttribute('aria-valuetext', '3');
			await quantity.press('ArrowRight');
			await expect(quantity).toHaveAttribute('aria-valuetext', '6');
			await form.locator('input[type="file"]').setInputFiles({
				name: 'trousers.png',
				mimeType: 'image/png',
				buffer: Buffer.from(await encodePngBytes(trousers))
			});
			await expect(form.getByText('PixelLab will receive your reference image.')).toBeVisible();
			await form.getByRole('link', { name: 'Advanced', exact: true }).click();
			const model = form.getByRole('button', { name: /^AI model:/ });
			const models = page.getByRole('menu', { name: 'AI model', exact: true });
			await model.click();
			await expect(models.getByRole('menuitemradio', { name: /Pro Flash/ })).toHaveAttribute(
				'aria-disabled',
				'true'
			);
			await expect(
				models
					.getByRole('menuitemradio', { name: /Pro Flash/ })
					.getByText('Remove the picture to use this model.')
			).toBeVisible();
			// Pro makes several looks too, one frame per look after the reference.
			const pro = models.getByRole('menuitemradio', { name: /Gear for any character, Pro/ });
			await expect(pro).not.toHaveAttribute('aria-disabled', 'true');
			await expect(pro.getByText('Looks can resemble each other.')).toBeVisible();
			await expect(pro.getByText('Pro (6 looks)')).toBeVisible();
			await pro.click();
			await expect(quantity).toHaveAttribute('aria-valuetext', '6');
			await quantity.press('End');
			await expect(quantity).toHaveAttribute('aria-valuetext', '8');
			await expect(createLooks).toBeVisible();
			await expect(createLooks).toHaveText(/^Create looks\s*· ~10 gens$/);
			await expect(createLooks).toHaveAccessibleDescription(/Pro \(8 looks\)/);
			await quantity.press('Home');
			await expect(quantity).toHaveAttribute('aria-valuetext', '3');
			await model.click();
			await models.getByRole('menuitemradio', { name: /Choose for me/ }).click();
			await expect(quantity).toHaveAttribute('aria-valuetext', '3');
			await quantity.press('ArrowRight');
			await expect(quantity).toHaveAttribute('aria-valuetext', '6');
			await form.getByRole('button', { name: /^Advanced/, expanded: true }).click();
		}
		const prompt = form.getByRole('textbox', { name: 'Describe the item', exact: true });
		const ideas = form.getByRole('group', { name: 'Ideas', exact: true });
		// Ideas step aside for typed text, which the second visit still holds.
		if (rememberedCount === '16') {
			await ideas.getByRole('button').first().click();
			await expect(prompt).not.toHaveValue('');
		}
		await prompt.fill(batchName);
		await expect(ideas).toHaveCount(0);
		if (rememberedCount === '16') {
			await prompt.press('Escape');
			await expect(looksTitle).toBeFocused();
			for (const exit of ['Back', 'Escape']) {
				if (exit === 'Back') await backToTryOn.click();
				else await quantity.press('Escape');
				await expect(form).toBeHidden();
				await expect(shop).toHaveAttribute('aria-selected', 'true');
				await expect(newLooksTile).toBeFocused();
				await expect(playback).toBeVisible();
				await newLooksTile.press('Enter');
				await expect(form).toBeVisible();
				await expect(looksTitle).toBeFocused();
				await expect(prompt).toHaveValue(batchName);
				await expect(quantity).toHaveAttribute('aria-valuetext', '6');
				await expect(legs).toBeChecked();
			}
			await expect(form.getByRole('button', { name: /^Create looks/ })).toHaveAccessibleDescription(
				/\(6 looks\).*South.*Other views may cost extra/
			);
			await expect(
				form.getByRole('button', { name: 'Remove reference', exact: true })
			).toBeVisible();
			await prompt.evaluate((field) => {
				const clipboardData = new DataTransfer();
				clipboardData.setData('text', 'x'.repeat(601));
				field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
			});
			await expect(
				page.getByText(
					'Only the first 600 characters fit, so the end of the pasted text was left out.'
				)
			).toBeVisible();
		}
		expect(posts).toEqual([]);
		await expect(createLooks).toBeInViewport();
		if (rememberedCount === '16') await prompt.press('Control+Enter');
		else await createLooks.click();
	}
	await requestPreviews('16');
	await expect(connect).toContainText(`Connecting starts generation for ${batchName}.`);
	await expect(connect).toContainText('Legs · South · Other views may cost extra.');
	await expect(connect.getByRole('button', { name: /^Connect/ })).toContainText('~10 gens');
	await expect(connect).toContainText('PixelLab will receive your reference image.');
	await expect(connect).toContainText('Inpaint V3 (6 looks)');
	await expect(connect.getByRole('button', { name: /^Connect/ })).toHaveAccessibleDescription(
		/Inpaint V3 \(6 looks\).*PixelLab will receive your reference image/
	);
	await connect.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(batch).toHaveCount(0);
	await form.getByRole('button', { name: 'Remove reference', exact: true }).click();
	await requestPreviews('6');
	await connect.getByLabel('Paste your Secret API key', { exact: true }).fill('fixture-draft-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	const progress = page.getByRole('progressbar', { name: `${batchName} progress` });
	await expect(progress).toHaveAttribute('aria-valuenow', '42');
	await expect(form).toBeHidden();
	await expect(shop).toHaveAttribute('aria-selected', 'true');
	await expect(batch).toBeFocused();
	await expect(batch).toHaveAccessibleDescription('6 looks');
	await expect(batch).toHaveAttribute('aria-disabled', 'true');
	const tile = batch.locator('..');
	await expect(tile.locator('.generation-time')).toHaveText(/min left/);
	const originalViewport = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 568 });
	const percentBox = (await tile.locator('.generation-percent').boundingBox())!;
	const ringBox = (await tile.locator('.generation-ring').boundingBox())!;
	const etaBox = (await tile.locator('.generation-time').boundingBox())!;
	expect(percentBox.y + percentBox.height).toBeLessThanOrEqual(ringBox.y);
	expect(ringBox.y + ringBox.height).toBeLessThanOrEqual(etaBox.y);
	await page.setViewportSize(originalViewport);
	await batch.click({ force: true });
	await batch.focus();
	await page.keyboard.press('Enter');
	await page.keyboard.press('Space');
	await expect(batch).toHaveAttribute('aria-expanded', 'false');
	await expect(page.locator('[data-item-draft-panel]')).toHaveCount(0);
	api.batchComplete = true;
	// The next queue poll can take 5 seconds, with more time to save and render the completed looks.
	await expect(progress).toHaveCount(0, { timeout: 15_000 });
	await expect(batch).toBeFocused();
	await expect(batch).toHaveAccessibleDescription('3 looks');
	const readyTile = (await batch.boundingBox())!;
	const name = (await batch.locator('.tile-name').boundingBox())!;
	expect(Math.abs(name.x + name.width / 2 - readyTile.x - readyTile.width / 2)).toBeLessThan(1);
	await expect(batch.locator('.case-count')).toHaveText('3');
	await expect(newLooksTile).toHaveCount(0);
	await expect(tryOnHeader.locator('.bu-section-count > [aria-hidden]')).toHaveText('3');
	await expect(batch).toHaveAttribute('aria-expanded', 'false');
	await expect(page.locator('[data-item-draft-panel] .bu-popover-arrow')).toHaveCount(0);
	expect(posts).toEqual(['/v2/inpaint-v3']);
	await expect(saved).toHaveCount(0);
	await batch.click();
	await expect(batch).toHaveAttribute('aria-expanded', 'true');
	await expect(batch).toBeVisible();
	await expect(review).toHaveAttribute('aria-labelledby', (await batch.getAttribute('id'))!);
	await expect(review).toBeVisible();
	await expect(showEquipped).toHaveCount(0);
	const arrow = review.locator(':scope > .bu-popover-arrow');
	await expect(arrow).toBeVisible();
	await expect(batch).toHaveAttribute('data-selected', 'true');
	const folderBox = (await batch.boundingBox())!;
	const arrowBox = (await arrow.boundingBox())!;
	expect(
		Math.abs(arrowBox.x + arrowBox.width / 2 - folderBox.x - folderBox.width / 2)
	).toBeLessThan(2);
	await batch.click();
	await expect(review).toHaveCount(0);
	await expect(batch).not.toHaveAttribute('data-selected');
	await chooseLookAction(randomLook);
	await expect(review.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0);
	await batch.press('Escape');
	await expect(batch).toBeFocused();
	await page.keyboard.down('Enter');
	await expect(first).toBeFocused();
	await page.keyboard.down('Enter');
	await page.keyboard.up('Enter');
	await expect(selectedLook).toHaveCount(0);
	await page.keyboard.press('Control+End');
	await expect(third).toBeFocused();
	await expect(selectedLook).toHaveCount(0);
	await page.keyboard.press('Space');
	await expect(third).toHaveAttribute('aria-pressed', 'true');
	await expect(addToWardrobe).toBeEnabled();
	await page.keyboard.press('Tab');
	await expect(
		review.getByRole('button', { name: `More options for ${batchName} 5` })
	).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(addToWardrobe).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(batch).toBeFocused();
	await chooseLookAction(randomLook);
	await expect(selectedLook).toHaveCount(1);
	await expect(groupTitle).toBeVisible();
	// The overview action edits individual looks in the open folder.
	await first.click();
	await expect.poll(() => tryOnStageShowsColor(page, rust)).toBe(true);
	await openLookMenu();
	await tryOnMenu.getByRole('menuitem', { name: 'Select…', exact: true }).click();
	await expect(batch).toHaveAttribute('aria-expanded', 'true');
	const editBar = page.getByRole('group', { name: 'Edit', exact: true });
	const bulkTrash = editBar.getByRole('button', { name: 'Trash…', exact: true });
	const looksInEdit = drafts.getByRole('checkbox');
	const editedLook = (index: number) =>
		drafts.getByRole('checkbox', { name: new RegExp(`^${batchName} ${index}\\b`) });
	await expect(looksInEdit).toHaveCount(3);
	await expect(bulkTrash).toBeDisabled();
	await looksInEdit.nth(0).press('Space');
	await looksInEdit.nth(1).click();
	await expect(editBar.getByText('2 selected', { exact: true })).toBeVisible();
	await expect(editBar.getByRole('button', { name: 'Keep', exact: true })).toBeEnabled();
	await expect.poll(() => tryOnStageShowsColor(page, rust)).toBe(true);
	await bulkTrash.click();
	const bulkConfirm = page.getByRole('alertdialog', {
		name: 'Move 2 items to Trash?'
	});
	await bulkConfirm.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(looksInEdit.nth(1)).toBeChecked();
	await bulkTrash.click();
	await bulkConfirm.getByRole('button', { name: 'Move to Trash', exact: true }).click();
	await expect(looksInEdit).toHaveCount(1);
	await expect(editedLook(1)).toHaveCount(0);
	await expect(editedLook(3)).toHaveCount(0);
	await expect(editedLook(5)).toBeVisible();
	const bulkNotice = page.locator('.bu-toast').filter({ hasText: /2 items/ });
	await bulkNotice.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(editedLook(1)).toBeVisible();
	await expect(editedLook(3)).toBeVisible();
	await expect(editedLook(5)).toBeVisible();
	await expect(bulkTrash).toBeDisabled();
	await editBar.getByRole('button', { name: 'Done', exact: true }).click();
	await first.click();

	const folderActions = review.locator('.folder-header > .tile-more');
	const folderActionPosition = () =>
		folderActions.evaluate((el) => {
			const box = el.getBoundingClientRect();
			const row = el.parentElement!.getBoundingClientRect();
			return { x: box.x - row.x, y: box.y - row.y, width: box.width, height: box.height };
		});
	const actionsBox = await folderActionPosition();
	const firstDrawName = await selectedLook.textContent();
	await chooseLookAction(randomLook);
	await expect(selectedLook).toHaveCount(1);
	expect(await selectedLook.textContent()).not.toBe(firstDrawName);
	await expect(randomLook).toBeFocused();
	await randomLookAndColors.click();
	await expect(randomLookAndColors).toBeFocused();
	for (const color of [rust, blue, olive])
		await expect.poll(() => tryOnStageShowsColor(page, color)).toBe(false);
	await randomLookAndColors.press('Enter');
	await expect(randomLookAndColors).toBeFocused();
	await chooseLookAction(takeOffLook);
	await expect(selectedLook).toHaveCount(0);
	await expect(tryOnMore).toBeFocused();
	await expectTakeOffDisabled();
	await expect(review).toBeVisible();
	await expect(groupTitle).toBeVisible();
	await expect(groupTitle.locator('[data-icon]')).toBeVisible();
	expect(await folderActionPosition()).toEqual(actionsBox);
	await tryOnMore.press('Escape');
	await expect(review).toBeHidden();
	await expect(batch).toBeFocused();
	await chooseLookAction(randomLook);
	await chooseLookAction(takeOffLook);
	await shop.hover();
	await newLooks.click();
	await expect(form).toBeVisible();
	await expect(looksTitle).toBeFocused();
	await page.mouse.move(0, 0);
	await page.keyboard.press('Escape');
	await expect(form).toBeHidden();
	await expect(newLooks).toBeFocused();
	await newLooks.press('Enter');
	await expect(form).toBeVisible();
	await expect(newLooks).toHaveCount(0);
	await expect(tryOnMore).toBeHidden();
	await expect(tryOnMenu).toBeHidden();
	await page.goBack();
	await expect(form).toBeHidden();
	await expect(shop).toHaveAttribute('aria-selected', 'true');
	await expect(newLooks).toBeFocused();
	await first.click();
	await expect.poll(() => tryOnStageShowsColor(page, rust)).toBe(true);
	await shop.hover();
	await newLooks.click();
	await expect(form).toBeVisible();
	await expect.poll(() => tryOnStageShowsColor(page, rust)).toBe(false);
	await backToTryOn.press('Enter');
	await expect(newLooks).toBeFocused();
	await expect(first).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => tryOnStageShowsColor(page, rust)).toBe(true);
	await chooseLookAction(takeOffLook);
	expect(posts).toEqual(['/v2/inpaint-v3']);
	await openTrash();
	await settings.getByRole('button', { name: 'Library', exact: true }).click();
	const nextBackup = page.waitForEvent('download');
	await settings.getByRole('button', { name: 'Back up library', exact: true }).click();
	const backup = await nextBackup;
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	const copy = await browser.newPage({ locale: 'en-US', viewport: page.viewportSize()! });
	try {
		const copyRequests: string[] = [];
		await copy.route('https://*.pixellab.ai/**', (route) => {
			copyRequests.push(route.request().method());
			return route.abort();
		});
		await copy.addInitScript(() => {
			localStorage.setItem('pixeldoll.agentKey', 'off');
			localStorage.setItem('pixeldoll.developerMode', '1');
		});
		await copy.goto(new URL('?workspace-copy', page.url()).href);
		await copy.getByLabel('Choose backup ZIP').setInputFiles({
			name: backup.suggestedFilename(),
			mimeType: 'application/zip',
			buffer: readFileSync((await backup.path())!)
		});
		await enterStudio(copy);
		await copy.getByRole('tab', { name: 'Try on', exact: true }).click();
		const copiedBatch = copy.locator('button[data-item-draft-case]').filter({ hasText: batchName });
		await expect(copiedBatch).toHaveAccessibleDescription('3 looks');
		await copiedBatch.click();
		const copiedReview = copy.locator('[data-item-draft-panel]');
		await copiedReview.getByRole('button', { name: new RegExp(`^${firstName}\\b`) }).click();
		await expect.poll(() => tryOnStageShowsColor(copy, rust)).toBe(true);
		await copiedReview.getByRole('button', { name: 'Keep', exact: true }).click();
		await copy.getByRole('tab', { name: 'Wardrobe', exact: true }).click();
		await equipmentGroup(copy, 'Legs');
		await expect(
			section(copy, 'Legs').locator('button[data-tile]').filter({ hasText: firstName })
		).toBeVisible();

		// West and East share a fit. Add independent North coverage to exercise a meaningful choice.
		const files = await unzip(readFileSync((await backup.path())!));
		const index = JSON.parse(new TextDecoder().decode(files.get('backup.json'))) as {
			characters: [string, StoredProject][];
		};
		const savedCharacter = index.characters.find(
			([, record]) => record.manifest.name === manifest.name
		)![1];
		const savedRig = savedCharacter.manifest.rig;
		const savedBody = savedCharacter.manifest.items.find(({ id }) => id === savedRig.baseItem)!;
		const bodyCells = savedBody.layers[0].cells!.default;
		const west = flipH(await decodePngBytes(files.get(`blobs/${bodyCells.south![0]!.slice(7)}`)!));
		const fittedBodyColor = [17, 161, 119, 255];
		const marker = west.data.findIndex((alpha, index) => index % 4 === 3 && alpha === 255);
		west.data.set(fittedBodyColor, marker - 3);
		const westHash = await cellHash(west);
		files.set(`blobs/${westHash.slice(7)}`, await encodePngBytes(west));
		bodyCells.west = [westHash];
		const jeansColor = [19, 144, 213, 255];
		const westJeans = flipH(trousers);
		for (let i = 0; i < westJeans.data.length; i += 4)
			if (westJeans.data[i + 3]) westJeans.data.set(jeansColor, i);
		const jeansHash = await cellHash(westJeans);
		files.set(`blobs/${jeansHash.slice(7)}`, await encodePngBytes(westJeans));
		const savedJeans = savedCharacter.manifest.items.find(({ name }) => name === 'Jeans')!;
		savedJeans.layers[0].cells!.default.west = [jeansHash];
		savedJeans.coverage?.push('default/west/0');
		bodyCells.north = [...bodyCells.south!];
		savedRig.directions.push({ id: 'west' }, { id: 'east', mirrorOf: 'west' }, { id: 'north' });
		for (const folder of Object.values(savedCharacter.itemVariations ?? {}))
			folder.plan.version = await sha256(
				itemVariantVersionInput(savedCharacter, folder.input.slot)
			);
		files.set('backup.json', new TextEncoder().encode(JSON.stringify(index)));
		const sideCopy = await zip([...files].map(([name, data]) => ({ name, data })));
		await copy.reload();
		await copy.getByLabel('Choose backup ZIP').setInputFiles({
			name: backup.suggestedFilename(),
			mimeType: 'application/zip',
			buffer: Buffer.from(sideCopy)
		});
		await enterStudio(copy);
		const removeFacing = async (name: string) => {
			await copy.locator('.project-btn').click();
			await currentCharacterAction(copy, 'View and edit…');
			const details = copy.getByRole('dialog', { name: manifest.name, exact: true });
			await openItemSection(details, 'Frame & directions');
			await details.getByRole('button', { name: /^Directions/ }).click();
			const directions = copy.getByRole('dialog', { name: 'Directions', exact: true });
			await directions.getByRole('button', { name: new RegExp(`^${name} direction\\b`) }).click();
			await directions.getByRole('button', { name: /^Review removal/ }).click();
			await copy
				.getByRole('alertdialog', { name: 'Remove direction?', exact: true })
				.getByRole('button', { name: 'Remove', exact: true })
				.click();
			await expect(directions).toBeHidden();
		};
		await removeFacing('South');
		await copy.getByRole('tab', { name: 'Try on', exact: true }).click();
		await expect(copiedBatch).toHaveAccessibleDescription('3 looks');
		await copiedBatch.click();
		await copiedReview.getByRole('button', { name: new RegExp(`^${firstName}\\b`) }).click();
		const fitPreview = copiedReview.getByRole('combobox', { name: 'Fit preview' });
		const copiedStage = copy.locator('.experience-stage .world-stage');
		const addFit = copiedReview.getByRole('button', { name: 'Keep', exact: true });
		const folderMore = copiedReview.locator('.folder-header > .tile-more');
		await expect(fitPreview.locator('option')).toHaveText(['North', 'East']);
		await expect(copiedReview.getByRole('heading', { name: batchName })).toBeVisible();
		const fitBox = (await fitPreview.boundingBox())!;
		const addBox = (await addFit.boundingBox())!;
		const moreBox = (await folderMore.boundingBox())!;
		expect(fitBox.height).toBe(addBox.height);
		expect(fitBox.x + fitBox.width).toBeLessThan(addBox.x);
		expect(fitBox.y).toBe(addBox.y);
		expect(moreBox.y + moreBox.height).toBeLessThan(fitBox.y);
		const folderArrow = copiedReview.locator(':scope > .bu-popover-arrow');
		const arrowStyle = await folderArrow.evaluate(
			(arrow: SVGElement, center) => {
				const original = arrow.getAttribute('style');
				arrow.style.insetInlineStart = `${center - arrow.parentElement!.getBoundingClientRect().left - 6}px`;
				return original;
			},
			addBox.x + addBox.width / 2
		);
		const withArrow = await addFit.screenshot({ animations: 'disabled' });
		await folderArrow.evaluate((arrow: SVGElement) => (arrow.style.visibility = 'hidden'));
		const withoutArrow = await addFit.screenshot({ animations: 'disabled' });
		if (!withArrow.equals(withoutArrow)) {
			await test
				.info()
				.attach('Keep with folder arrow', { body: withArrow, contentType: 'image/png' });
			await test
				.info()
				.attach('Keep without folder arrow', { body: withoutArrow, contentType: 'image/png' });
		}
		expect(withArrow.equals(withoutArrow), 'The folder arrow must not paint on Keep').toBe(true);
		await folderArrow.evaluate((arrow, original) => {
			if (original === null) arrow.removeAttribute('style');
			else arrow.setAttribute('style', original);
		}, arrowStyle);
		await copiedReview.locator('.folder-header').hover();
		await folderMore.click();
		await expect(
			copiedReview.getByRole('menu', { name: `More options for ${batchName}` })
		).toBeVisible();
		await copy.keyboard.press('Escape');
		await fitPreview.selectOption('east');
		expect((await fitPreview.boundingBox())!.width).toBe(fitBox.width);
		await expect(copiedStage).toHaveAttribute('data-facing', 'east');
		await expect.poll(() => tryOnStageShowsColor(copy, fittedBodyColor)).toBe(true);
		await fitPreview.selectOption('north');
		await expect(copiedStage).toHaveAttribute('data-facing', 'north');
		await expect.poll(() => tryOnStageShowsColor(copy, rust)).toBe(true);

		await removeFacing('North');
		await copy.getByRole('tab', { name: 'Try on', exact: true }).click();
		if ((await copiedBatch.getAttribute('aria-expanded')) !== 'true') await copiedBatch.click();
		const fittedLook = copiedReview.getByRole('button', { name: new RegExp(`^${firstName}\\b`) });
		await fittedLook.click();
		await expect(addFit).toBeEnabled();
		await expect(fitPreview).toHaveCount(0);
		await expect(copiedStage).toHaveAttribute('data-facing', 'east');
		await expect.poll(() => tryOnStageShowsColor(copy, rust)).toBe(true);
		await copiedReview.getByRole('button', { name: 'Jeans', exact: true }).click();
		await expect(copiedStage).toHaveAttribute('data-facing', 'east');
		await expect.poll(() => tryOnStageShowsColor(copy, jeansColor)).toBe(true);
		await copiedReview.getByRole('button', { name: 'Empty', exact: true }).click();
		await expect(copiedStage).toHaveAttribute('data-facing', 'east');
		await expect.poll(() => tryOnStageShowsColor(copy, jeansColor)).toBe(false);
		await fittedLook.click();
		await addFit.click();
		await expect(copiedBatch).toHaveAccessibleDescription('2 looks');
		await expect(fittedLook).toHaveCount(0);
		await expect(copiedBatch).toBeFocused();
		await expect(copiedStage).toHaveAttribute('data-facing', 'east');
		await equipmentGroup(copy, 'Legs');
		await expect(
			section(copy, 'Legs').locator('button[data-tile]').filter({ hasText: firstName })
		).toBeVisible();

		await removeFacing('East');
		await copy.getByRole('tab', { name: 'Try on', exact: true }).click();
		if ((await copiedBatch.getAttribute('aria-expanded')) !== 'true') await copiedBatch.click();
		const uncheckedLook = copiedReview.getByRole('button', {
			name: new RegExp(`^${uncheckedName}\\b`)
		});
		await uncheckedLook.click();
		const fitWarning = copiedReview.getByRole('button', { name: 'Needs a look', exact: true });
		await expect(fitWarning).toBeVisible();
		const warningText = 'This look may not line up with the current pose.';
		const tileWarning = uncheckedLook.locator('[data-kind="check"]');
		await expect(tileWarning).toBeVisible();
		await expect(tileWarning).toHaveAttribute('title', warningText);
		await expect(uncheckedLook).toHaveAccessibleDescription(warningText);
		const wornCheck = uncheckedLook.locator('.bu-tile-check');
		await expect(wornCheck).toBeVisible();
		const selectedWarningX = (await tileWarning.boundingBox())!.x;
		const copiedDrafts = copiedReview.getByRole('group', { name: 'Looks', exact: true });
		const currentOutfit = copiedDrafts.getByRole('button', { name: 'Jeans', exact: true });
		const emptyTile = copiedDrafts.getByRole('button', { name: 'Empty', exact: true });
		await expect(currentOutfit.locator('.bu-tile-check')).toHaveCount(0);
		await currentOutfit.click();
		await expect(currentOutfit.locator('.bu-tile-check')).toBeVisible();
		await expect(wornCheck).toHaveCount(0);
		await expect(tileWarning).toBeVisible();
		expect((await tileWarning.boundingBox())!.x).toBeLessThan(selectedWarningX);
		await emptyTile.click();
		await expect(emptyTile.locator('.bu-tile-check')).toBeVisible();
		await expect(currentOutfit.locator('.bu-tile-check')).toHaveCount(0);
		await uncheckedLook.click();
		await expect(wornCheck).toBeVisible();
		await expect(emptyTile.locator('.bu-tile-check')).toHaveCount(0);
		const uncheckedTile = uncheckedLook.locator('..');
		await uncheckedTile.getByRole('button', { name: /More options for/ }).press('Enter');
		await expect(uncheckedTile.locator('.item-menu-marks')).toBeVisible();
		await expect(
			uncheckedTile.locator('.item-menu-marks li').filter({ hasText: warningText })
		).toHaveText(warningText);
		await copy.keyboard.press('Escape');
		await expect(fitPreview).toHaveCount(0);
		await expect(addFit).toBeEnabled();
		await expect(copiedStage).toHaveAttribute('data-facing', 'west');
		await expect.poll(() => tryOnStageShowsColor(copy, blue)).toBe(true);
		await fitWarning.hover();
		const details = copy.getByRole('tooltip').filter({ hasText: warningText });
		await expect(details).toBeVisible();
		await expect(details).toHaveText(warningText);
		await copy.keyboard.press('Escape');
		await expect(details).toBeHidden();
		await fitWarning.click();
		await expect(details).toBeVisible();
		await addFit.click();
		await expect(copiedBatch).toHaveAccessibleDescription('1 look');
		await expect(uncheckedLook).toHaveCount(0);
		await equipmentGroup(copy, 'Legs');
		await expect(
			section(copy, 'Legs').locator('button[data-tile]').filter({ hasText: uncheckedName })
		).toBeVisible();
		expect(copyRequests).toEqual([]);
	} finally {
		await copy.close();
	}
	// The copy has its own context; the original page must not have sent anything else meanwhile.
	expect(posts).toEqual(['/v2/inpaint-v3']);
});

test('saved Try on looks hold up in the overview, phone and landscape, live views, Trash, Activity, Keep, Tier changes and reload', async ({
	page,
	context
}) => {
	const {
		manifest,
		equipmentColor,
		rust,
		blue,
		api,
		posts,
		shop,
		equipped,
		railOverview,
		playback,
		showEquipped,
		equippedItems,
		batchName,
		batch,
		tryOnHeader,
		tryOnMore,
		newLooks,
		newLooksTile,
		randomLook,
		randomLookAndColors,
		takeOffLook,
		chooseLookAction,
		expectTakeOffDisabled,
		saved,
		form,
		tierNotice,
		connect,
		review,
		drafts,
		candidate,
		first,
		second,
		third,
		firstName,
		addToWardrobe,
		selectedLook,
		settings,
		trash,
		restoreRow,
		trashAction,
		moveToTrash,
		openTrash,
		restoreFromTrash,
		outfit,
		empty,
		showsColor
	} = await tryOnLooksFixture(page, context);
	// The same six-look batch as above, bought directly: the first test covers the form, Connect and progress.
	api.batchComplete = true;
	await newLooksTile.click();
	await form
		.getByRole('radiogroup', { name: 'Slot', exact: true })
		.getByRole('radio', { name: 'Legs', exact: true })
		.click();
	const quantity = form.getByRole('slider', { name: 'How many looks?', exact: true });
	await quantity.press('Home');
	await quantity.press('ArrowRight');
	await expect(quantity).toHaveAttribute('aria-valuetext', '6');
	await form.getByRole('textbox', { name: 'Describe the item', exact: true }).fill(batchName);
	await form.getByRole('button', { name: /^Create looks/ }).click();
	await connect.getByLabel('Paste your Secret API key', { exact: true }).fill('fixture-draft-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(batch).toHaveAccessibleDescription('3 looks', { timeout: 15_000 });
	expect(posts).toEqual(['/v2/inpaint-v3']);
	const fittingStage = page.locator('.experience-stage .world-stage');
	const marker = 'data-gear-mark';
	// A closed suitcase points to the slot as worn. Hovering never tries on a look.
	await checkPickerHover(batch, review, 'jeans');
	const overviewList = page.locator('#wardrobe-list');
	await batch.hover();
	await expect(fittingStage).toHaveAttribute(marker, 'jeans');
	await overviewList.evaluate(async (list) => {
		list.scrollTo({ top: 6, behavior: 'instant' });
		// The list checks hover on the next frame. Preview consumes that decision on its draw loop.
		await new Promise<void>((resolve) =>
			requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
		);
	});
	await expect(overviewList).toHaveJSProperty('scrollTop', 6);
	await expect(fittingStage).toHaveAttribute(marker, 'jeans');
	await overviewList.evaluate((list) =>
		list.scrollTo({ top: list.scrollHeight, behavior: 'instant' })
	);
	await expect(fittingStage).not.toHaveAttribute(marker);
	await overviewList.evaluate((list) => list.scrollTo({ top: 0, behavior: 'instant' }));
	// Start where the first test ends: the folder open with no look selected.
	await batch.click();
	await expect(review).toBeVisible();
	await expect(selectedLook).toHaveCount(0);
	await expect(fittingStage).toHaveAttribute(marker, 'jeans');
	const cover = batch.locator('[data-covers]');
	await expect(cover).toHaveAttribute('data-covers', '3');
	await expect(cover.locator('canvas')).toHaveCount(3);
	const startingViewport = page.viewportSize()!;
	const overviewTabs = overviewList.getByRole('tablist', { name: 'Wardrobe' });
	const overviewIcons = overviewTabs.locator('.overview-tab svg');
	const overviewCount = tryOnHeader.locator('.bu-section-count > [aria-hidden]');
	await overviewList.evaluate((list) => (list.style.maxInlineSize = '280px'));
	await expect(overviewCount).toBeHidden();
	await expect(overviewIcons.first()).toBeVisible();
	await overviewList.evaluate((list) => (list.style.maxInlineSize = '250px'));
	await expect(overviewIcons.first()).toBeHidden();
	await expect(overviewTabs.getByRole('tab', { name: 'Equipped' })).toBeVisible();
	await expect(overviewTabs.getByRole('tab', { name: 'Try on' })).toBeVisible();
	await expect(tryOnMore).toBeVisible();
	const tabsBox = (await overviewTabs.boundingBox())!;
	const overviewActionsBox = (await tryOnHeader.boundingBox())!;
	expect(
		Math.abs(tabsBox.y + tabsBox.height / 2 - overviewActionsBox.y - overviewActionsBox.height / 2)
	).toBeLessThan(2);
	expect(tabsBox.x + tabsBox.width).toBeLessThanOrEqual(overviewActionsBox.x);
	await overviewList.evaluate((list) => list.style.removeProperty('max-inline-size'));
	for (const viewport of [
		{ width: 320, height: 568 },
		{ width: 844, height: 390 }
	]) {
		await page.setViewportSize(viewport);
		await expect(review).toBeVisible();
		await expect(tryOnHeader.locator('.bu-section-count .sr')).toHaveText('3 looks');
		await expectTakeOffDisabled();
		await tryOnMore.press('Enter');
		await expect(randomLook).toBeFocused();
		await randomLook.press('Enter');
		await expect(randomLook).toBeFocused();
		await expect(fittingStage).toHaveAttribute(marker, await lookTileId(selectedLook));
		await randomLookAndColors.press('Enter');
		await expect(randomLookAndColors).toBeFocused();
		await page.keyboard.press('Escape');
		const dividers = playback.locator('.playback-sep');
		await expect(dividers).toHaveCount(2);
		await expect(dividers.first()).toBeVisible();
		await expect(dividers.last()).toBeVisible();
		await expect
			.poll(() =>
				selectedLook.evaluate((tile) => {
					const rect = tile.getBoundingClientRect();
					return tile.contains(
						document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
					);
				})
			)
			.toBe(true);
		await expect(tryOnMore).toBeFocused();
		const plusBox = (await newLooks.boundingBox())!;
		const moreBox = (await tryOnMore.boundingBox())!;
		expect(plusBox.x + plusBox.width).toBeLessThanOrEqual(moreBox.x);
		await tryOnMore.click();
		for (const control of [newLooks, tryOnMore, randomLook, randomLookAndColors, takeOffLook]) {
			await expect(control).toBeVisible();
			await expect
				.poll(async () => (await control.boundingBox())?.width)
				.toBeGreaterThanOrEqual(44);
			await expect
				.poll(async () => (await control.boundingBox())?.height)
				.toBeGreaterThanOrEqual(44);
		}
		await takeOffLook.click();
		await expectTakeOffDisabled();
		await expect(fittingStage).toHaveAttribute(marker, 'jeans');
		await expect.poll(async () => (await outfit.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		await expect.poll(async () => (await empty.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		await expect
			.poll(async () => {
				const folder = await batch.boundingBox();
				const panel = await review.boundingBox();
				return !!folder && !!panel && panel.y >= folder.y + folder.height;
			})
			.toBe(true);
	}
	await page.setViewportSize(startingViewport);
	await expect
		.poll(async () => {
			const upper = await outfit.boundingBox();
			const lower = await empty.boundingBox();
			const draft = await first.boundingBox();
			return !!upper && !!lower && !!draft && draft.height <= upper.height + lower.height + 8;
		})
		.toBe(true);
	await expect(outfit).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => showsColor([58, 84, 150, 255])).toBe(true);
	await first.click();
	await expect.poll(() => showsColor(rust)).toBe(true);
	await expect(fittingStage).toHaveAttribute(marker, await lookTileId(first));
	const point = (await tryOnPoint(page, rust))!;
	await outfit.focus();
	const openPanel = await review.elementHandle();
	await page.mouse.click(point.x, point.y);
	await expect(first).toBeFocused();
	// Returning to a look must not tear down and reopen the scrolling panel.
	expect(await openPanel.evaluate((panel) => panel.isConnected)).toBe(true);
	await expect(first).toHaveAttribute('aria-pressed', 'true');
	await second.click();
	await expect(first).toHaveAttribute('aria-pressed', 'false');
	await expect(second).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => showsColor(blue)).toBe(true);
	const retainedLook = await lookTileId(second);
	await expect(fittingStage).toHaveAttribute(marker, retainedLook);
	// Closing the suitcase releases its marker but keeps the temporary comparison.
	await page.mouse.click(1, 1);
	await expect(review).toBeHidden();
	await expect(batch).toHaveAttribute('aria-expanded', 'false');
	await expect(fittingStage).not.toHaveAttribute(marker);
	await expect.poll(() => showsColor(blue)).toBe(true);
	await batch.hover();
	await expect(fittingStage).toHaveAttribute(marker, retainedLook);
	await batch.press('Enter');
	await expect(second).toBeFocused();
	await expect(second).toHaveAttribute('aria-pressed', 'true');
	await expect(fittingStage).toHaveAttribute(marker, await lookTileId(second));
	await expect(playback).toContainText(`Trying on ${batchName} 3`);
	await expect(railOverview).toHaveAttribute('data-filled');
	await expect(railOverview).toHaveAccessibleDescription(`Trying on ${batchName} 3`);
	await expect(playback).toContainText('Standing · South');
	await expect(playback.getByRole('button', { name: 'Mount settings', exact: true })).toBeVisible();
	await expect(playback.getByRole('button', { name: 'View frames', exact: true })).toHaveCount(0);
	await fittingStage.press('f');
	await expect(fittingStage).not.toHaveAttribute(marker);
	await expect(fittingStage).toHaveAttribute('data-mount', /^character south \d+$/);
	const mountFrame = await fittingStage.getAttribute('data-mount');
	await expect(fittingStage).not.toHaveAttribute('data-mount', mountFrame!, { timeout: 3500 });
	await expect(fittingStage).toHaveAttribute('data-mount', /^character south \d+$/);
	await expect(fittingStage).toHaveAttribute('data-clip', 'default');
	await expect(fittingStage).toHaveAttribute('data-cell', '0');
	await expect.poll(() => showsColor(blue)).toBe(true);
	await fittingStage.press('f');
	await expect(fittingStage).not.toHaveAttribute('data-mount');
	await expect.poll(() => showsColor(blue)).toBe(true);
	await expect.poll(() => showsColor(equipmentColor)).toBe(true);
	const headGear = section(page, 'Head').locator('button[data-tile="fixture-hat"]');
	await equipmentGroup(page, 'Head');
	await section(page, 'Head').getByRole('button', { name: 'Empty head', exact: true }).click();
	await expect(headGear).toHaveAttribute('aria-pressed', 'false');
	await expect(review).toBeHidden();
	await expect(playback).toContainText(`Trying on ${batchName} 3`);
	await expect.poll(() => showsColor(equipmentColor)).toBe(false);
	await expect.poll(() => showsColor(blue)).toBe(true);
	await headGear.click();
	await expect(headGear).toHaveAttribute('aria-pressed', 'true');
	await expect(review).toBeHidden();
	await expect(railOverview.locator('.bu-rail-dot')).toHaveCSS('opacity', '0.9');
	await expect.poll(() => showsColor(equipmentColor)).toBe(true);
	await expect.poll(() => showsColor(blue)).toBe(true);
	await expect(equippedItems).toHaveAttribute('title', 'Show equipped items');
	await expect(equippedItems).toHaveAttribute('aria-pressed', 'true');
	await equippedItems.click();
	await expect(equippedItems).toHaveAttribute('aria-pressed', 'false');
	const tryOnHidden = headGear.locator('[data-kind="hidden"][title="Hidden during try-on"]');
	await expect(tryOnHidden).toBeVisible();
	await expect(headGear).toHaveAccessibleName(/hidden during try-on/);
	await expect(headGear).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => showsColor(equipmentColor)).toBe(false);
	await expect.poll(() => showsColor(blue)).toBe(true);
	await equippedItems.click();
	await expect(tryOnHidden).toHaveCount(0);
	await expect.poll(() => showsColor(equipmentColor)).toBe(true);
	await equippedItems.click();
	const comparedPlayer = (await playback.boundingBox())!;
	await showEquipped.click();
	await expect(showEquipped).toHaveCount(0);
	await expect(railOverview).not.toHaveAttribute('data-filled');
	await expect(tryOnHidden).toHaveCount(0);
	await expect.poll(() => showsColor(equipmentColor)).toBe(true);
	await batch.click();
	await expect(review).toBeVisible();
	await expect(selectedLook).toHaveCount(0);
	await expect.poll(() => showsColor(blue)).toBe(false);
	expect((await playback.boundingBox())!.height).toBe(comparedPlayer.height);
	await second.click();
	for (const viewName of ['Top-down', 'Side-scroller']) {
		await expect(showEquipped).toBeVisible();
		await expect(equippedItems).toHaveAttribute('aria-pressed', 'false');
		await expect(tryOnHidden).toHaveCount(1);
		// The live views keep the look on, worn over the outfit like gear, and name it on the stage.
		await page.getByRole('button', { name: viewName, exact: true }).click();
		await expect(playback).toHaveCount(0);
		await expect(tryOnHidden).toHaveCount(0);
		await expect(
			page.locator('.stage-toast', { hasText: `Trying on ${batchName} 3` })
		).toBeVisible();
		await expect(review).toBeHidden();
		await expect.poll(() => showsColor(blue)).toBe(true);
		await expect.poll(() => showsColor(equipmentColor)).toBe(true);
		await page.getByRole('button', { name: 'Preview', exact: true }).click();
		await batch.click();
		await expect(review).toBeVisible();
		await expect(second).toHaveAttribute('aria-pressed', 'true');
		await expect(selectedLook).toHaveCount(1);
		await expect(playback).toContainText(`Trying on ${batchName} 3`);
		await expect.poll(() => showsColor(blue)).toBe(true);
	}
	const secondY = (await second.boundingBox())!.y;
	await empty.click();
	await expect(empty).toHaveAttribute('aria-pressed', 'true');
	await expect(fittingStage).toHaveAttribute(marker, 'slot:legs');
	await expect(railOverview).not.toHaveAttribute('data-filled');
	await expect(showEquipped).toHaveCount(0);
	await expect(equippedItems).toHaveCount(0);
	await expect(playback.getByRole('button', { name: 'View frames', exact: true })).toBeVisible();
	await expect.poll(() => showsColor(blue)).toBe(false);
	await expect.poll(() => showsColor([58, 84, 150, 255])).toBe(false);
	await outfit.click();
	await expect(outfit).toHaveAttribute('aria-pressed', 'true');
	expect((await second.boundingBox())!.y).toBe(secondY);
	await expect.poll(() => showsColor([58, 84, 150, 255])).toBe(true);
	await empty.click();
	await chooseLookAction(takeOffLook);
	await expectTakeOffDisabled();
	await expect(fittingStage).toHaveAttribute(marker, 'jeans');
	await expect.poll(() => showsColor([58, 84, 150, 255])).toBe(true);
	await second.click();
	await second.press('Escape');
	await expect(review).toBeHidden();
	await expect(fittingStage).not.toHaveAttribute(marker);
	await expect(batch).toHaveAttribute('aria-expanded', 'false');
	await expect(batch).toBeFocused();
	await batch.click();
	await second.click();
	await shop.press('ArrowLeft');
	await expect(equipped).toBeFocused();
	await expect(equipped).toHaveAttribute('aria-selected', 'true');
	await expect(playback).toBeVisible();
	await expect(railOverview).toHaveAccessibleName('Equipped');
	await expect(batch).toHaveCount(0);
	await expect.poll(() => showsColor(blue)).toBe(false);
	await expect.poll(() => showsColor([58, 84, 150, 255])).toBe(true);
	await shop.click();
	await batch.click();
	await first.click({ button: 'right' });
	await expect(page.getByRole('menuitem', { name: 'Keep', exact: true })).toBeFocused();
	await expect(trashAction.and(page.locator('.bu-separator + .danger'))).toBeVisible();
	await expect(trashAction.locator('[data-surface-chevron]')).toBeVisible();
	await second.click();
	await expect(trashAction).toBeHidden();
	await expect(second).toHaveAttribute('aria-pressed', 'false');
	// A nested menu consumes the tile press, but both the menu and the folder still dismiss.
	// Keep both tiles visible before opening it. Scrolling the trigger away dismisses the menu before the press.
	const menuViewport = page.viewportSize()!;
	await page.setViewportSize({ ...menuViewport, height: 1200 });
	await expect(headGear).toBeInViewport({ ratio: 1 });
	await first.click({ button: 'right' });
	await expect(trashAction).toBeVisible();
	await expect(headGear).toBeInViewport({ ratio: 1 });
	const outsidePoint = await headGear.evaluate((tile) => {
		const rect = tile.getBoundingClientRect();
		for (const x of [rect.left + 12, rect.right - 12])
			for (const y of [rect.bottom - 12, rect.top + 12])
				if (tile.contains(document.elementFromPoint(x, y))) return { x, y };
		throw new Error('The menu covers the entire outside tile');
	});
	await page.mouse.click(outsidePoint.x, outsidePoint.y);
	await expect(trashAction).toBeHidden();
	await expect(review).toBeHidden();
	await expect(headGear).toHaveAttribute('aria-pressed', 'true');
	await page.setViewportSize(menuViewport);
	await batch.click();
	await first.click({ button: 'right' });
	const touch = await page.context().newCDPSession(page);
	await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
	const secondName = `${batchName} 3`;
	const secondMore = drafts.getByRole('button', {
		name: `More options for ${secondName}`,
		exact: true
	});
	await expect(secondMore).toHaveCSS('opacity', '1');
	await expect
		.poll(async () => (await secondMore.boundingBox())?.height)
		.toBeGreaterThanOrEqual(44);
	const secondBox = (await second.boundingBox())!;
	await touch.send('Input.dispatchTouchEvent', {
		type: 'touchStart',
		touchPoints: [{ x: secondBox.x + secondBox.width / 3, y: secondBox.y + secondBox.height / 2 }]
	});
	await expect(
		page.getByRole('menu', { name: `More options for ${secondName}`, exact: true })
	).toBeVisible();
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false });
	await expect(second).toHaveAttribute('aria-pressed', 'false');
	await trashAction.press('Escape');
	await expect(trashAction).toBeHidden();
	await first.press('Shift+F10');
	await moveToTrash(firstName);
	await expect(first).toHaveCount(0);
	await expect(candidate(4)).toHaveCount(0);
	await page.evaluate(() => {
		localStorage.setItem('pixeldoll.theme', 'light');
		localStorage.setItem('pixellabApiKey', 'fixture-draft-key');
	});
	await reloadStudio(page);
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	await shop.click();
	await expect(batch).toHaveAccessibleDescription('2 looks');
	await expect(cover).toHaveAttribute('data-covers', '2');
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'View and edit…');
	const details = page.getByRole('dialog', { name: manifest.name, exact: true });
	await openItemSection(details, 'Frame & directions');
	await details.getByRole('button', { name: /^Adjust frame/ }).click();
	const frame = page.getByRole('dialog', { name: 'Adjust frame', exact: true });
	await expect(frame).toContainText(
		'Try on looks stay saved on their original pose, but can’t be finished.'
	);
	await frame.getByRole('button', { name: 'Larger frame', exact: true }).click();
	await frame.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(frame).toBeHidden();
	// The looks keep the body they were drawn on and can still be kept on the resized one.
	await shop.click();
	await batch.click();
	await second.click();
	await expect(addToWardrobe).toBeEnabled();
	await page.locator('.header-undo').click();
	await expect(page.locator('.header-redo')).toHaveAccessibleName('Redo Adjust frame');
	await expect(review).toBeHidden();
	await batch.click();
	await expect(first).toHaveCount(0);
	await second.click();
	await expect(equippedItems).toHaveAttribute('aria-pressed', 'true');
	await expect(tryOnHidden).toHaveCount(0);
	await expect.poll(() => showsColor(blue)).toBe(true);
	await addToWardrobe.click();
	await expect(second).toHaveCount(0);
	await expect(candidate(6)).toHaveCount(0);
	await expect(third).toBeVisible();
	await batch.click();
	await expect(batch).toHaveAttribute('aria-expanded', 'false');
	await expect(review).toBeHidden();
	await expect(batch).toHaveAccessibleDescription('1 look');
	await expect(cover).toHaveAttribute('data-covers', '1');
	const folderMenu = page.getByRole('menu', { name: `More options for ${batchName}`, exact: true });
	const dangerColor = await page.locator('.studio-app').evaluate((element) => {
		const swatch = document.createElement('span');
		swatch.style.color = getComputedStyle(element).getPropertyValue('--bu-danger');
		return swatch.style.color;
	});
	async function expectFolderTrash() {
		await expect(trashAction).toBeVisible();
		await expect(trashAction).toHaveCSS('color', dangerColor);
		await expect(trashAction.locator('[data-surface-chevron]')).toBeVisible();
	}
	await batch.click({ button: 'right' });
	await expect(batch).toHaveAttribute('aria-expanded', 'false');
	await expectFolderTrash();
	await expect(folderMenu.getByRole('menuitem', { name: 'Select…', exact: true })).toBeVisible();
	await expect(trashAction.and(folderMenu.locator('.bu-separator + button'))).toBeVisible();
	await trashAction.press('Escape');
	await batch.click();
	await batch.click({ button: 'right' });
	await expect(batch).toHaveAttribute('aria-expanded', 'true');
	await expectFolderTrash();
	await expect(folderMenu.getByRole('menuitem', { name: 'Select…', exact: true })).toBeVisible();
	await expect(trashAction.and(folderMenu.locator('.bu-separator + button'))).toBeVisible();
	await trashAction.press('Escape');
	await review.getByRole('button', { name: `More options for ${batchName}`, exact: true }).click();
	await moveToTrash(batchName);
	await expect(batch).toHaveCount(0);

	// Clear finished while the paid receipt is referenced only by the Trash.
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page
		.locator('#experience-options')
		.getByRole('button', { name: /^Activity/ })
		.click();
	const activity = page.getByRole('dialog', { name: 'Activity', exact: true });
	await activity.getByText('Details', { exact: true }).click();
	const receipt = activity.getByRole('row').filter({ hasText: batchName });
	await expect(receipt).toContainText('inpaint-v3');
	await activity.getByRole('button', { name: 'Clear finished', exact: true }).click();
	await expect(page.locator('.bu-toast-region')).toContainText('Cleared 0 finished jobs');
	await expect(receipt).toContainText('inpaint-v3');
	await activity.getByRole('button', { name: 'Close', exact: true }).click();

	await openTrash();
	await expect(restoreRow(batchName)).toBeVisible();
	await restoreFromTrash(firstName);
	await expect(trash.getByRole('alert')).toContainText(
		'Bring back the suitcase first, then restore this look.'
	);
	await expect(restoreRow(firstName)).toBeFocused();
	await restoreFromTrash(batchName);
	await expect(restoreRow(batchName)).toHaveCount(0);
	await expect(restoreRow(firstName)).toBeVisible();
	await expect(trash.getByRole('alert')).toHaveCount(0);
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(batch).toHaveAccessibleDescription('1 look');

	await openTrash();
	await restoreFromTrash(firstName);
	await expect(restoreRow(firstName)).toHaveCount(0);
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(batch).toHaveAccessibleDescription('2 looks');
	await batch.click();
	await expect(candidate(4)).toHaveCount(0);
	await expect(second).toHaveCount(0);
	await expect(candidate(6)).toHaveCount(0);
	await first.click();
	await expect.poll(() => showsColor(rust)).toBe(true);
	await addToWardrobe.click();
	await expect(first).toHaveCount(0);
	await expect(candidate(4)).toHaveCount(0);
	await third.click({ button: 'right' });
	await page.getByRole('menuitem', { name: /^(Keep|Finish…)/ }).click();
	await expect(review).toBeHidden();
	await expect(batch).toHaveCount(0);
	await expect(newLooksTile).toBeVisible();
	await page.getByRole('tab', { name: 'Wardrobe', exact: true }).click();
	await equipmentGroup(page, 'Legs');
	await expect(saved).toHaveCount(3);
	await shop.click();
	await shop.hover();
	await newLooks.click();
	await form.getByRole('slider', { name: 'How many looks?', exact: true }).press('End');
	await form.getByRole('textbox', { name: 'Describe the item', exact: true }).fill(batchName);
	const createDrafts = form.getByRole('button', { name: /^Create looks/ });
	await expect(tierNotice).toBeVisible();
	await expect(createDrafts).toBeDisabled();
	// The model, count and Tier lines sit together left of the action, centered on it.
	const summary = form.locator('.creation-summary');
	await expect(summary.getByText('PixelLab Tier 2 required', { exact: true })).toBeVisible();
	await expect(
		summary.locator('.creation-scope', { hasText: /^(Inpaint V3|Pro Flash|Pro) \(\d+ looks\)$/ })
	).toBeVisible();
	await expect(createDrafts).toHaveAccessibleDescription(/PixelLab Tier 2 required/);
	const summaryBox = (await summary.boundingBox())!;
	const noticeBox = (await tierNotice.boundingBox())!;
	const actionBox = (await createDrafts.boundingBox())!;
	// Back at desktop width, the entire blocker fits beside the priced action.
	expect(summaryBox.x + summaryBox.width).toBeLessThan(actionBox.x);
	expect(noticeBox.x + noticeBox.width).toBeLessThan(actionBox.x);
	expect(summaryBox.y + summaryBox.height / 2).toBeCloseTo(actionBox.y + actionBox.height / 2, 0);
	expect(noticeBox.y).toBeGreaterThanOrEqual(actionBox.y);
	expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(actionBox.y + actionBox.height);
	for (const tier of ['Tier 2', 'Tier 3']) {
		api.plan = tier;
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page
			.locator('#experience-options')
			.getByRole('button', { name: /^Activity/ })
			.click();
		const balance = page.waitForResponse((response) => response.url().endsWith('/v2/balance'));
		await activity.getByRole('button', { name: 'Refresh balance', exact: true }).click();
		await balance;
		await activity.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(tierNotice).toBeHidden();
		await expect(createDrafts).toBeEnabled();
		expect(await createDrafts.boundingBox()).toEqual(actionBox);
	}
	expect(posts).toEqual(['/v2/inpaint-v3']);
	await page.reload();
	await shop.click();
	await expect(form).toBeHidden();
	await shop.hover();
	await newLooks.click();
	await expect(form.getByRole('textbox', { name: 'Describe the item', exact: true })).toHaveValue(
		''
	);
});

test('a paid item draft saves to Wardrobe when its finish settles after reload', async ({
	page,
	context
}) => {
	const { manifest, images, jeans } = await sheetCharacter();
	const body = manifest.items[0];
	manifest.name = 'Finish recovery fixture';
	manifest.items = [body];
	manifest.rig.animations.push({
		id: 'crouch',
		kind: 'state',
		cells: 1,
		loop: true,
		frames: [{ cell: 0, ms: 100 }]
	});
	const cells = body.layers[0].cells!;
	cells.crouch = Object.fromEntries(
		Object.entries(cells.walk).map(([direction, frames]) => [direction, [frames[1]]])
	);
	manifest.rig.baseHash = body.baseHash = await baseHashOf(
		manifest.rig,
		storedCellHashes(manifest.rig, cells)
	);
	const archive = await zip(await projectEntries({ manifest, images }));
	const name = 'Finished trousers';
	const api = new CharacterApi();
	const posts: string[] = [];
	const outputs = new Map<string, { type: string; base64: string }[]>();
	let finishSettled = false;
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (request.method() === 'GET' && url.pathname === '/v2/balance')
			return route.fulfill({ json: await (await api.handle('GET', request.url())).json() });
		if (request.method() === 'POST') {
			posts.push(url.pathname);
			if (url.pathname !== '/v2/edit-animation-v2' || posts.length > 2) return route.abort();
			const id = posts.length === 1 ? 'preview' : 'paid-finish';
			const { description, frames } = request.postDataJSON() as EditAnimationV2;
			const directions =
				id === 'preview'
					? (['south', 'south', 'south', 'south'] as const)
					: (['south', 'east', 'north'] as const);
			expect(frames).toHaveLength(directions.length);
			if (id === 'preview')
				expect(description).toMatch(
					/^The last frame is a design reference\..* Each numbered frame shows/
				);
			expect(description).toContain(
				id === 'preview'
					? 'pixel art mannequin facing south (front view).'
					: '1 cells default facing east (side view), 1 cells default facing north (back view).'
			);
			outputs.set(
				id,
				await Promise.all(
					frames.map(async ({ image }, index) => {
						const result = await decodePngBytes(base64ToBytes(image.base64));
						const look = structuredClone(jeans(directions[index], 0));
						// Try on skips repeated looks, so each look after the first gets its own shade.
						if (id === 'preview')
							for (let i = 0; i < look.data.length; i += 4)
								if (look.data[i + 3]) look.data[i] = (look.data[i] + index * 16) % 256;
						// The preview's last frame is the reference.
						if (id !== 'preview' || index < frames.length - 1) over(result, look);
						return {
							type: 'base64',
							base64: Buffer.from(await encodePngBytes(result)).toString('base64')
						};
					})
				)
			);
			return route.fulfill({ status: 202, json: { background_job_id: id } });
		}
		const id = url.pathname.split('/').at(-1) ?? '';
		const output = outputs.get(id);
		if (url.pathname.startsWith('/v2/background-jobs/') && output) {
			if (id === 'paid-finish' && !finishSettled)
				return route.fulfill({ json: { id, status: 'processing', created_at: '' } });
			return route.fulfill({
				json: {
					id,
					status: 'completed',
					created_at: '',
					usage: { type: 'generations', generations: 10 },
					last_response: { images: output }
				}
			});
		}
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'fixture-draft-key');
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
		name: 'finish.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(archive)
	});
	await page.getByRole('img', { name: 'Character import preview', exact: true }).waitFor();
	await page
		.getByRole('dialog', { name: 'Import from file', exact: true })
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	await expect(page.locator('.project-btn')).toContainText(manifest.name);
	const shop = page.getByRole('tab', { name: 'Try on', exact: true });
	const equipped = page.getByRole('tab', { name: 'Equipped', exact: true });
	const experience = page.locator('.experience');
	const stage = page.locator('.world-stage');
	const framing = () =>
		experience.evaluate((element) =>
			['--feet-x', '--feet-y', '--world-x', '--world-y', '--world-w', '--world-h'].map((key) =>
				getComputedStyle(element).getPropertyValue(key)
			)
		);
	const viewport = page.viewportSize()!;
	await expect(stage).toHaveAttribute('data-lineup', /\S+ \S+/);
	const desktopFraming = await framing();
	const desktopLineup = (await stage.getAttribute('data-lineup'))!;
	await shop.click();
	await expect(stage).toHaveAttribute('data-lineup', desktopLineup);
	await expect.poll(framing).toEqual(desktopFraming);
	await equipped.click();
	await expect(stage).toHaveAttribute('data-lineup', /\S+ \S+/);
	await expect.poll(framing).toEqual(desktopFraming);

	const originalZoom = Number(await stage.getAttribute('data-scene-zoom'));
	const zoom = async () => Number(await stage.getAttribute('data-scene-zoom'));
	await stage.press('+');
	await expect.poll(zoom).toBeGreaterThan(originalZoom);
	const chosenZoom = await zoom();
	const zoomedFraming = await framing();
	const zoomedLineup = (await stage.getAttribute('data-lineup'))!;
	await shop.click();
	await expect(stage).toHaveAttribute('data-lineup', zoomedLineup);
	await expect.poll(framing).toEqual(zoomedFraming);
	const modes = page.getByRole('group', { name: 'Character view', exact: true });
	for (const mode of ['Top-down', 'Side-scroller']) {
		await modes.getByRole('button', { name: mode, exact: true }).click();
		await expect(stage).toHaveAttribute('data-feet-y', /\d/);
		// Try on stays open across views.
		await expect(shop).toHaveAttribute('aria-selected', 'true');
		await expect.poll(zoom).toBe(chosenZoom);
	}
	await modes.getByRole('button', { name: 'Preview', exact: true }).click();
	await expect(shop).toHaveAttribute('aria-selected', 'true');
	await expect.poll(framing).toEqual(zoomedFraming);
	await stage.press('+');
	await expect.poll(zoom).toBeGreaterThan(chosenZoom);
	await stage.press('-');
	await expect.poll(zoom).toBe(chosenZoom);
	await stage.press('-');
	await expect.poll(zoom).toBe(originalZoom);
	const manualFraming = await framing();
	await equipped.click();
	await expect.poll(framing).toEqual(manualFraming);
	await page.getByRole('button', { name: 'Reset scene zoom', exact: true }).click();
	await expect.poll(framing).toEqual(desktopFraming);

	await page.setViewportSize({ width: 320, height: 568 });
	await expect(experience).toHaveClass(/sheet-layout/);
	await expect(page.locator('.world-actors')).toHaveJSProperty('width', 320);
	const phoneFraming = await framing();
	const phoneLineup = (await stage.getAttribute('data-lineup'))!;
	await shop.click();
	await expect(stage).toHaveAttribute('data-lineup', phoneLineup);
	await expect.poll(framing).toEqual(phoneFraming);
	await equipped.click();
	await expect(stage).toHaveAttribute('data-lineup', phoneLineup);
	await expect.poll(framing).toEqual(phoneFraming);
	await page.setViewportSize(viewport);
	await shop.click();
	const draftCase = page.locator('button[data-item-draft-case]').filter({ hasText: name });
	// Several looks are numbered; the test finishes and saves the first.
	const firstLook = `${name} 1`;
	const panel = page
		.getByRole('region', { name, exact: true })
		.and(page.locator('[data-item-draft-panel]'));
	const saved = section(page, 'Legs').locator('button[data-tile]').filter({ hasText: name });
	await page.locator('[data-trail="shop.newDrafts"]').click();
	const form = creationPanel(page, 'New try on');
	await form
		.getByRole('radiogroup', { name: 'Slot', exact: true })
		.getByRole('radio', { name: 'Legs', exact: true })
		.click();
	const itemName = form.getByRole('textbox', { name: 'Item name (optional)', exact: true });
	await itemName.fill(name);
	await form.getByRole('textbox', { name: 'Describe the item', exact: true }).fill('blue jeans');
	const importItems = page
		.locator('.experience-header')
		.getByRole('button', { name: 'Import items', exact: true });
	await importItems.click();
	const importMenu = page.getByRole('menu', { name: 'Import items', exact: true });
	await expect(importMenu.getByRole('menuitem').or(importMenu.getByRole('separator'))).toHaveText([
		'From file…',
		'From PixelLab…',
		'',
		'Draw…',
		'Extract from dressed image…'
	]);
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Import items', exact: true })
		.getByRole('button', { name: 'Back to New try on', exact: true })
		.click();
	await expect(importItems).toBeFocused();
	await expect(itemName).toHaveValue(name);
	// Pro makes one frame per look, with the reference as an extra first frame.
	await form.getByRole('link', { name: 'Advanced', exact: true }).click();
	await form.getByRole('button', { name: /^AI model:/ }).click();
	await page
		.getByRole('menu', { name: 'AI model', exact: true })
		.getByRole('menuitemradio', { name: /Gear for any character, Pro/ })
		.click();
	await form.getByRole('slider', { name: 'How many looks?', exact: true }).press('Home');
	await form.locator('input[type="file"]').setInputFiles({
		name: 'jeans.png',
		mimeType: 'image/png',
		buffer: Buffer.from(await encodePngBytes(jeans('south', 0)))
	});
	await expect(form.getByText('PixelLab will receive your reference image.')).toBeVisible();
	await form.getByRole('button', { name: /^Create looks/ }).click();
	await expect(draftCase).toHaveAccessibleDescription('3 looks');
	await draftCase.click({ button: 'right' });
	const keepReady = page.getByRole('menuitem', { name: 'Keep ready looks', exact: true });
	await expect(keepReady).toHaveAttribute('aria-disabled', 'true');
	await keepReady.press('Escape');
	await draftCase.click();
	const drafts = panel.getByRole('group', { name: 'Looks', exact: true });
	await expect(drafts.getByRole('button', { name: 'Empty', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	const beforeComparison = await framing();
	await drafts
		.getByRole('button', { name: /^Finished trousers\b/ })
		.first()
		.click();
	await expect(stage).toHaveAttribute('data-lineup', 'south');
	await expect.poll(framing).toEqual(beforeComparison);
	const addLook = panel.getByRole('button', {
		name: `Finish ${firstLook} · ~10 gens`,
		exact: true
	});
	await addLook.evaluate((button) => button.setAttribute('data-test-original-action', ''));
	await drafts
		.getByRole('button', { name: /^Finished trousers\b/ })
		.first()
		.click();
	await expect(addLook).toHaveAttribute('aria-busy', 'false');
	await expect(addLook).toHaveAttribute('data-test-original-action', '');
	// The same node can still flash gray between two gold Finish labels.
	const secondLook = drafts.getByRole('button', { name: `${name} 2`, exact: true });
	await addLook.evaluate((button) => {
		// A transition can report the same color in OKLab instead of RGB.
		const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
		function appearance() {
			ctx.fillStyle = getComputedStyle(button).backgroundColor;
			ctx.fillRect(0, 0, 1, 1);
			return [
				ctx.getImageData(0, 0, 1, 1).data.join(),
				(button as HTMLButtonElement).innerText,
				button.getBoundingClientRect().width
			].join('|');
		}
		const ready = appearance();
		const observer = new MutationObserver(() => {
			if (button.ariaBusy !== 'true') return;
			observer.disconnect();
			if (button.ariaDisabled === 'true' && appearance() === ready)
				button.setAttribute('data-test-steady', '');
		});
		observer.observe(button, { attributeFilter: ['aria-busy'] });
	});
	await secondLook.click();
	const nextFinish = panel.getByRole('button', {
		name: `Finish ${name} 2 · ~10 gens`,
		exact: true
	});
	await expect(nextFinish).toBeEnabled();
	await expect(nextFinish).toHaveAttribute('data-test-steady', '');
	await drafts.getByRole('button', { name: 'Empty', exact: true }).click();
	await drafts
		.getByRole('button', { name: /^Finished trousers\b/ })
		.first()
		.click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Select…', exact: true }).click();
	await drafts
		.getByRole('checkbox', { name: /^Finished trousers\b/ })
		.first()
		.click();
	const bulk = page.getByRole('group', { name: 'Edit', exact: true });
	await expect(
		drafts.getByRole('checkbox', { name: /^Finished trousers\b/ }).first()
	).toHaveAccessibleDescription(/Needs Finish/);
	await expect(bulk.getByRole('button', { name: 'Keep ready looks', exact: true })).toBeDisabled();
	await bulk.getByRole('button', { name: 'Done', exact: true }).click();
	await drafts
		.getByRole('button', { name: /^Finished trousers\b/ })
		.first()
		.click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Finish…', exact: true }).click();
	const finish = page.getByRole('dialog', {
		name: `Finish ${firstLook}`,
		exact: true
	});
	await expect(finish).toContainText(
		'Draws the remaining standing views, then saves the look to Wardrobe.'
	);
	await expect(finish.getByRole('button', { name: 'Slot: Legs', exact: true })).toBeDisabled();
	await finish.getByText('Advanced', { exact: true }).click();
	await expect(finish.getByText('Fit method', { exact: true })).toBeVisible();
	await expect(finish.getByText('Direct edit', { exact: true })).toBeVisible();
	await expect(finish.getByRole('combobox')).toHaveCount(0);
	expect(posts).toEqual(['/v2/edit-animation-v2']);
	await finish.getByRole('button', { name: 'Finish · ~10 gens', exact: true }).click();
	await expect(finish).toBeHidden();
	await expect.poll(() => outputs.size).toBe(2);
	await expect(saved).toHaveCount(0);
	await draftCase.click();
	await expect(draftCase).toHaveAttribute('aria-expanded', 'false');
	await expect(panel).toBeHidden();
	await page.getByRole('button', { name: `More options for ${name}`, exact: true }).click();
	await page
		.getByRole('menu', { name: `More options for ${name}`, exact: true })
		.getByRole('menuitem', { name: 'Move to Trash…', exact: true })
		.click();
	const pendingTrash = page.getByRole('alertdialog', { name: `Move ${name} to Trash?` });
	await expect(
		pendingTrash.getByRole('button', { name: 'Move to Trash', exact: true })
	).toBeDisabled();
	await expect(pendingTrash).toContainText('Wait until PixelLab is done drawing');
	await pendingTrash.getByRole('button', { name: 'Cancel', exact: true }).click();
	await reloadStudio(page);
	await equipmentGroup(page, 'Legs');
	// A failed local publish leaves the paid look available for comparison in all returned views.
	await page.evaluate((itemName) => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (
				this.name === 'projects' &&
				value?.manifest?.items?.some((item: { name: string }) => item.name === itemName)
			)
				throw new DOMException('Fixture publish failure', 'QuotaExceededError');
			return put.call(this, value, key);
		};
	}, firstLook);
	finishSettled = true;
	await shop.click();
	await draftCase.click();
	const normalFacing = (await stage.getAttribute('data-facing'))!;
	const look = drafts.getByRole('button', { name: firstLook, exact: true });
	await look.click();
	const frame = panel.getByRole('combobox', { name: 'Frame', exact: true });
	const eastJeans = jeans('east', 0);
	const sample = (47 * eastJeans.w + 45) * 4;
	const denim = Array.from(eastJeans.data.slice(sample, sample + 4));
	const showsJeans = () => tryOnStageShowsColor(page, denim);
	await frame.selectOption('default/east/0');
	await expect(stage).toHaveAttribute('data-facing', 'east');
	await expect.poll(showsJeans).toBe(true);
	await drafts.getByRole('button', { name: 'Empty', exact: true }).click();
	await expect.poll(showsJeans).toBe(false);
	await expect(stage).toHaveAttribute('data-facing', normalFacing);
	await look.click();
	await expect(frame).toHaveValue('default/east/0');
	await expect.poll(showsJeans).toBe(true);

	await reloadStudio(page);
	await equipmentGroup(page, 'Legs');
	await expect(saved).toHaveCount(1);
	await shop.click();
	// The two looks that were not finished stay in Try on.
	await expect(draftCase).toHaveAccessibleDescription('2 looks');
	expect(posts).toEqual(['/v2/edit-animation-v2', '/v2/edit-animation-v2']);
	const persisted = await page.evaluate(
		({ projectName, itemName }) =>
			new Promise<Manifest>((resolve, reject) => {
				const open = indexedDB.open('pixeldoll');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const db = open.result;
					const read = db.transaction('projects').objectStore('projects').getAll();
					read.onerror = () => reject(read.error);
					read.onsuccess = () => {
						const records: { manifest?: Manifest }[] = read.result;
						db.close();
						const manifest = records.find(
							(record) =>
								record.manifest?.name === projectName &&
								record.manifest.items.some((item) => item.name === itemName)
						)?.manifest;
						if (manifest) resolve(manifest);
						else reject(new Error(`Saved item ${itemName} not found`));
					};
				};
			}),
		{ projectName: manifest.name, itemName: firstLook }
	);
	expect(persisted.rig.animations.map(({ id }) => id)).toEqual(['default', 'walk', 'crouch']);
	const item = persisted.items.find((item) => item.name === firstLook)!;
	expect(item.coverage?.slice().sort()).toEqual([
		'default/east/0',
		'default/north/0',
		'default/south/0'
	]);
	expect(item.layers.map((layer) => Object.keys(layer.cells ?? {}))).toEqual([['default']]);
});

test('the item sheet offers one priced edit-images-v2 request and holds its result for review', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	const outputs = new Map<string, Record<string, unknown>>();
	// A synthetic 92 px, four-direction character whose jeans have only their standing design (test/fixtures/item-sheet.ts).
	const character = await sheetCharacter(),
		views = ['south', 'east', 'north'] as const,
		measured = itemSheetWindows(
			character.manifest,
			character.images,
			character.manifest.items.find((it) => it.id === 'jeans')!,
			'walk',
			views
		)!,
		plan = itemSheetCells('walk', 'default', views, 6, measured),
		gens = itemSheetLayout(measured.cell, 3, 6)!.gens;
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					subscription: {
						plan: 'Free trial',
						type: 'generations',
						status: 'trial',
						generations: 40,
						total: 40
					},
					credits: { type: 'usd', usd: 0 }
				}
			});
		if (request.method() === 'POST' && path === '/v2/edit-images-v2') {
			posts.push(path);
			const sent = await decodePngBytes(
				Buffer.from(request.postDataJSON().edit_images[0].image.base64, 'base64')
			);
			// The offline model draws the jeans on every frame, but redraws the body in the north row (a failed, usable view).
			const sheet = answer(sent, plan, measured.cell, character.jeans, (dir) =>
				dir === 'north' ? 'naked' : 'jeans'
			);
			const id = `offline-item-sheet-${posts.length}`,
				base64 = Buffer.from(await encodePngBytes(sheet)).toString('base64');
			outputs.set(id, { images: [{ type: 'base64', base64, format: 'png' }] });
			return route.fulfill({ status: 202, json: { background_job_id: id } });
		}
		const id = path.split('/').at(-1)!;
		if (outputs.has(id))
			return route.fulfill({
				json: {
					id,
					status: 'completed',
					created_at: '',
					usage: { type: 'generations', generations: 15 },
					last_response: outputs.get(id)
				}
			});
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-item-sheet-key');
		localStorage.setItem('pixeldoll.developerMode', '1');
		localStorage.setItem(
			'pixeldoll.creation.moves',
			JSON.stringify({ model: 'skeleton-v3', frames: 'auto', itemDrawing: 'sheet' })
		);
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const fixture = {
		manifest: character.manifest,
		images: Object.fromEntries(
			await Promise.all(
				[...character.images].map(
					async ([h, im]) => [h, Buffer.from(await encodePngBytes(im)).toString('base64')] as const
				)
			)
		)
	};
	const projectId: string = await page.evaluate(async (raw) => {
		const statePath = '/src/studio/state.svelte.ts',
			createPath = '/src/studio/create.ts',
			pngPath = '/src/lib/image/pngraw.ts';
		const s = await import(statePath),
			create = await import(createPath),
			png = await import(pngPath);
		const images = new Map();
		for (const [h, b64] of Object.entries(raw.images as Record<string, string>))
			images.set(h, await png.decodePngBytes(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
		const id = await create.saveCopy({ manifest: raw.manifest, images }, 'Sheet fixture');
		await s.refreshProjects();
		await s.openProject(id);
		s.ui.anim = 'walk';
		s.pick('jeans');
		return id;
	}, fixture);
	const walkCells = () =>
		page.evaluate(async (id) => {
			const dbPath = '/src/lib/store/db.ts',
				db = await import(dbPath);
			const rec = await db.get('projects', id);
			return rec.manifest.items.find((it: { id: string }) => it.id === 'jeans').layers[0].cells
				.walk;
		}, projectId);
	const pane = await selectedItemDetails(page);
	await openItemSection(pane, 'Moves & states');
	const make = pane.getByRole('button', { name: /^Generate \d+ moves?/ });
	await expect(make).toContainText(`~${gens} gens`);
	await expect(make).toBeEnabled();
	await pane.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
	const api = page.getByRole('dialog', { name: 'API calls', exact: true });
	await expect(api).toContainText('/edit-images-v2');
	await expect(api).toContainText('one sheet');
	await expect(api).not.toContainText('/edit-animation-v2');
	await api.getByRole('button', { name: 'Close API calls', exact: true }).click();
	await make.click();
	const review = page.getByRole('dialog', { name: 'Review item redraw' });
	await expect(review.getByRole('img', { name: 'Redrawn frame 6', exact: true })).toHaveCount(3);
	await expect(review).toContainText('North, frame 6');
	// The failed north view is shown, but kept only on request.
	await expect(
		review.getByRole('checkbox', {
			name: 'Also keep North, which did not pass their checks',
			exact: true
		})
	).not.toBeChecked();
	expect(await walkCells()).toBeUndefined();
	await review.getByRole('button', { name: 'Use redrawn frames', exact: true }).click();
	await expect
		.poll(async () => Object.keys((await walkCells()) ?? {}).sort())
		.toEqual(['east', 'south']);
	// The accepted redraw is saved: no recovery of saved frames is offered for it.
	await expect(page.getByText(/^Use saved frames to check/)).toHaveCount(0);
	expect(posts).toEqual(['/v2/edit-images-v2']);
});

test('unsafe imported equipment prices its frozen route and discloses suspicious joints on held offers', async ({
	page,
	context
}, info) => {
	const posts: string[] = [],
		errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await context.route('https://api.pixellab.ai/**', (route) => {
		posts.push(route.request().method());
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const fixture = await targetedRepairFixture(page);
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id),
			m = rec.manifest,
			item = m.items.find((i: { id: string }) => i.id === id);
		item.slot = 'torso_inner';
		const points = m.rig.rest.south.keypoints.map((p: { label: string }) => {
			const side = p.label.startsWith('LEFT') ? -1 : p.label.startsWith('RIGHT') ? 1 : 0;
			const joint = p.label.replace(/^(LEFT|RIGHT) /, '');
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
			)[joint];
			return { label: p.label, x: 0.5 + side * spread, y };
		});
		const bad = points.map((p: { label: string; x: number }) =>
			/SHOULDER|HIP/.test(p.label)
				? { ...p, x: 1 - p.x }
				: p.label === 'LEFT EAR'
					? { ...p, x: 0.62 }
					: p
		);
		m.rig.rest.south.keypoints = points;
		const walk = m.rig.animations.find((a: { id: string }) => a.id === 'walk');
		walk.sources.south = {
			route: 'import',
			keypoints: Array.from({ length: walk.cells }, (_, i) => (i === 1 ? bad : points))
		};
		for (const layer of item.layers) delete layer.cells.walk.south;
		item.coverage = item.coverage.filter((key: string) => !key.startsWith('walk/south/'));
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
		s.ui.anim = 'walk';
		s.ui.dir = 'south';
		s.ui.all = false;
		s.wear(id);
		s.pick(id);
		s.ui.group = 'torso_inner';
	}, fixture.itemId);
	await inspectStage(page);
	const stageMake = page.locator('.stage-note').getByRole('button', {
		name: /(?:Reuse the design|Redraw on this move|Find joints, then reuse)/
	});
	await expect(stageMake).toContainText('~10 gens');
	await openItemSection(await selectedItemDetails(page), 'Moves & states');
	await expect(page.getByRole('button', { name: /^Generate \d+ moves?/ })).toContainText(
		'~10 gens'
	);
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id),
			item = rec.manifest.items.find((i: { id: string }) => i.id === id);
		item.slot = 'main_hand';
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
		s.wear(id);
		s.pick(id);
	}, fixture.itemId);
	// A held item cannot use the frozen grid. It used to be refused here; it is now priced on its measured joints with the
	// suspicious frames named on the quote before anything is bought.
	await openItemSection(page.locator('dialog.item-detail[open]'), 'Moves & states');
	await expect(page.getByRole('button', { name: /^Generate \d+ moves?/ })).toBeEnabled();
	await expect(page.getByRole('button', { name: /^Generate \d+ moves?/ })).toContainText('gens');
	await expect(
		page
			.locator('.bu-notice[data-size="compact"]')
			.filter({ hasText: 'Some measured joints look unusual' })
			.first()
	).toContainText('frame 2');
	await page
		.locator('dialog.item-detail[open]')
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	await inspectStage(page);
	await expect(stageMake).toBeEnabled();
	await expect(
		page
			.locator('.stage-note .bu-notice[data-size="compact"]')
			.filter({ hasText: 'Some measured joints look unusual' })
	).toBeVisible();
	expect(posts).toEqual([]);
	expect(errors).toEqual([]);
});

for (const change of ['artwork', 'account', 'unchanged'] as const) {
	test(`deferred item repair keeps consent tied to the price (${change})`, async ({
		page,
		context
	}, info) => {
		const posts: { path: string; imageSize: unknown; maskSize: unknown }[] = [];
		await context.route('https://api.pixellab.ai/**', async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (route.request().method() === 'GET' && path.endsWith('/balance'))
				await route.fulfill({
					json: {
						subscription: {
							type: 'generations',
							status: 'active',
							plan: change === 'artwork' ? 'Tier 1' : 'Tier 2',
							generations: 42,
							total: 100
						},
						credits: { usd: 1 }
					}
				});
			else if (route.request().method() === 'POST') {
				const body = route.request().postDataJSON();
				posts.push({
					path,
					imageSize: body.inpainting_image?.size,
					maskSize: body.mask_image?.size
				});
				await route.fulfill({ status: 422, json: { detail: 'Synthetic repair refusal' } });
			} else await route.abort();
		});
		await page.addInitScript(() => {
			localStorage.setItem('pixeldoll.agentKey', 'off');
			localStorage.setItem(
				'pixeldoll.tips',
				'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
			);
			localStorage.setItem('pixeldoll.visited', '1');
		});
		await openStudio(
			page,
			info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
		);
		const fixture = await targetedRepairFixture(page);
		if (change === 'account') await oversizedItemFixture(page, fixture.itemId);
		await page.evaluate(
			async ({ id, change }) => {
				const path = '/src/studio/state.svelte.ts',
					s = await import(path);
				if (change === 'unchanged') {
					const dbPath = '/src/lib/store/db.ts',
						db = await import(dbPath),
						rec = await db.get('projects', s.doc.id),
						west = rec.manifest.rig.animations.find((a: { id: string }) => a.id === 'walk').sources
							.west;
					west.measured = west.keypoints;
					await db.put('projects', s.doc.id, rec);
					await s.openProject(s.doc.id);
				}
				s.ui.anim = 'walk';
				s.ui.dir = 'west';
				s.pick(id);
			},
			{ id: fixture.itemId, change }
		);
		await openFrameReplacement(await selectedItemDetails(page));
		const repair = page.getByRole('button', { name: /^Repair \S+ view/ });
		const quoted = change === 'account' ? 30 : 10;
		await expect(repair).toContainText(`~${quoted} gens`);
		await repair.click();
		const connect = page.getByRole('dialog', { name: 'Connect PixelLab' });
		const submit = connect.getByRole('button', { name: 'Connect', exact: true });
		await expect(submit).toContainText(`~${quoted} gens`);
		await expect(submit).toHaveAccessibleDescription(
			new RegExp(`${fixture.itemName} · Walk · west.*${quoted} gens`, 'i')
		);
		if (change === 'artwork') await oversizedItemFixture(page, fixture.itemId);
		await connect
			.getByLabel('Paste your Secret API key', { exact: true })
			.fill('synthetic-delayed-item-key');
		await submit.click();
		if (change === 'unchanged') {
			await expect(
				page.getByRole('dialog', { name: 'Repair item frames', exact: true })
			).toContainText('The Steel longsword repair request did not finish');
			expect(posts).toEqual([
				{
					path: '/v2/inpaint-v3',
					imageSize: { width: 256, height: 192 },
					maskSize: { width: 256, height: 192 }
				}
			]);
		} else {
			await expect(page.locator('dialog.item-detail[open]')).toBeVisible();
			await expect(repair).toContainText(change === 'account' ? '~15 gens' : '~30 gens');
			await expect(
				page.getByText('The source or quote changed. Check the cost again before generating.', {
					exact: true
				})
			).toBeVisible();
			expect(posts).toEqual([]);
		}
	});
}

test('reviewed joint-check recovery reuses cached body identity, discloses charges and persists consent before work', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (r) => {
		if (r.request().method() === 'GET' && new URL(r.request().url()).pathname.endsWith('/balance'))
			await r.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 1 }
				}
			});
		else {
			// New move reads the linked character for free to learn which ready-made actions fit it.
			if (!(r.request().method() === 'GET' && /\/v2\/characters\/[^/]+$/.test(r.request().url())))
				posts.push(r.request().method());
			await r.abort();
		}
	});
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const { itemId } = await targetedRepairFixture(page);
	const original = await page.evaluate(async (itemId) => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const projectPath = '/src/lib/store/project.ts',
			projectModule = await import(projectPath),
			posePath = '/src/lib/rig/poses.ts',
			poses = await import(posePath);
		const clipPath = '/src/lib/rig/clips.ts',
			clips = await import(clipPath),
			createPath = '/src/studio/create.ts',
			create = await import(createPath);
		const queuePath = '/src/lib/pixellab/queue.ts',
			q = await import(queuePath),
			routePath = '/src/lib/pixellab/routes.ts',
			routes = await import(routePath);
		const normPath = '/src/lib/rig/normalize.ts',
			norm = await import(normPath),
			pngPath = '/src/lib/image/pngraw.ts',
			pngRaw = await import(pngPath);
		const spec = {
			id: 'slash',
			action: 'slash',
			frames: 8,
			items: [itemId],
			seed: 421,
			replace: true,
			dirs: ['west'],
			poseStyle: 'visible-side-v1'
		};
		const { rec, project } = await projectModule.loadProject(s.doc.id),
			rig = rec.manifest.rig,
			rest = rig.rest.west,
			image = project.images.get(rest.image);
		const keypoints = poses
			.authoredPoses(
				spec.action,
				poses.fromApi(rest.keypoints, rig.cell),
				'west',
				rig.cell.w,
				spec.poseStyle
			)
			.map((p: unknown) => poses.toApi(p, rig.cell));
		const req = clips.rawClip({
			first: await create.b64(image),
			rest: rest.keypoints,
			keypoints,
			description: rec.character.looks,
			action: 'slash, empty hands, no weapon, no props, no effects',
			dir: 'west',
			seed: spec.seed + 101,
			view: rig.view
		});
		const sha = await db.putBlob(await pngRaw.encodePngBytes(image));
		const secondImage = { ...image, data: new Uint8ClampedArray(image.data) };
		for (let i = 0; i < secondImage.data.length; i += 4)
			if (secondImage.data[i + 3]) {
				secondImage.data[i] ^= 32;
				break;
			}
		const secondSha = await db.putBlob(await pngRaw.encodePngBytes(secondImage));
		const raw = {
			id: 'offline-body-done',
			tag: 'studio-move',
			method: req.method,
			endpoint: req.path,
			...(await q.requestIdentity(req)),
			state: 'done',
			attempts: 1,
			nextAt: 0,
			createdAt: Date.now(),
			jobs: [
				{
					id: 'offline-results',
					status: 'done',
					done: true,
					results: keypoints.map((_: unknown, i: number) => ({
						label: String(i),
						sha: i ? secondSha : sha
					}))
				}
			],
			gens: 3,
			usd: 0
		};
		await db.put('jobs', raw.id, raw);
		const clean = clips.largestComponent(norm.normalize(image, 64, 64, 128, 64).img).img;
		const estimate = routes.routes.estimateSkeleton(routes.png(await create.b64(clean)));
		const lost = {
			id: 'offline-joint-lost',
			tag: 'studio-move',
			method: estimate.method,
			endpoint: estimate.path,
			...(await q.requestIdentity(estimate)),
			state: 'lost',
			attempts: 1,
			nextAt: 0,
			createdAt: Date.now() + 1,
			submittedAt: Date.now(),
			jobs: [],
			gens: 0,
			usd: 0,
			error: 'Synthetic HTTP 500; unknown paid outcome'
		};
		await db.put('jobs', lost.id, lost);
		const secondClean = clips.largestComponent(
			norm.normalize(secondImage, 64, 64, 128, 64).img
		).img;
		const pendingReq = routes.routes.estimateSkeleton(routes.png(await create.b64(secondClean)));
		await db.put('jobs', 'offline-joint-pending', {
			...lost,
			id: 'offline-joint-pending',
			state: 'queued',
			attempts: 0,
			...(await q.requestIdentity(pendingReq))
		});
		await db.put('projects', 'studio-move', {
			id: 'studio-move',
			projectId: s.doc.id,
			spec,
			status: 'failed',
			error: 'Joint-check outcome unknown',
			progress: { step: 'save', done: 0, total: 1, recIds: [] }
		});
		return { spec, projectId: s.doc.id };
	}, itemId);
	await reloadStudio(page);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			state = await import(statePath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const record = await db.get('projects', state.doc.id),
			excluded = new Set(
				Object.values(record.manifest.rig.rest as Record<string, { image: string }>).map((rest) =>
					rest.image.slice(7)
				)
			);
		for (const job of await db.all('jobs'))
			for (const sub of job.jobs ?? [])
				for (const result of sub.results ?? []) excluded.add(result.sha);
		const hash = record.manifest.items
			.filter((item: { id: string }) => item.id !== record.manifest.rig.baseItem)
			.flatMap((item: { layers: { cells: Record<string, Record<string, string[]>> }[] }) =>
				item.layers.flatMap((layer) =>
					Object.values(layer.cells).flatMap((dirs) => Object.values(dirs).flat())
				)
			)
			.find((hash: string) => hash && !excluded.has(hash.slice(7)));
		if (!hash) throw new Error('Recovery fixture needs unrelated equipment pixels');
		const restCallbacks: (() => void)[] = [];
		const original = IDBObjectStore.prototype.get,
			audit: {
				reads: number;
				stacks: string[];
				failProject: boolean;
				pauseRest: boolean;
				ready: boolean;
				release: () => void;
			} = {
				reads: 0,
				stacks: [],
				failProject: true,
				pauseRest: true,
				ready: false,
				release: () => {
					audit.pauseRest = false;
					for (const complete of restCallbacks.splice(0)) complete();
				}
			},
			restHash = record.manifest.rig.rest.west.image.slice(7);
		(window as unknown as { recoveryBlobAudit: typeof audit }).recoveryBlobAudit = audit;
		IDBObjectStore.prototype.get = function (query) {
			if (this.name === 'projects' && query === record.id && audit.failProject)
				throw new Error('Synthetic project storage failure');
			if (this.name === 'blobs' && query === hash.slice(7)) {
				const error = new Error('Unrelated equipment must not be decoded for recovery');
				audit.reads++;
				audit.stacks.push(error.stack ?? error.message);
				throw error;
			}
			if (this.name === 'blobs' && query === restHash && audit.pauseRest) {
				const transaction = this.transaction;
				Object.defineProperty(transaction, 'oncomplete', {
					set(callback: (this: IDBTransaction, event: Event) => void) {
						transaction.addEventListener(
							'complete',
							(event) => {
								if (audit.pauseRest) {
									restCallbacks.push(() => callback.call(transaction, event));
									audit.ready = true;
								} else callback.call(transaction, event);
							},
							{ once: true }
						);
					}
				});
			}
			return original.call(this, query);
		};
	});
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		s.ui.sheet = 'move';
	});
	const sheet = page.getByRole('dialog', { name: /^Redraw / });
	await expect(sheet).toContainText('Joint-check outcome unknown');
	await expect(sheet.getByText('Reusing your items', { exact: true })).not.toHaveClass(/\bdone\b/);
	// A failed review read is shown with a free Try again; Generate again stays available (startMove guards live requests).
	await expect(sheet).toContainText('Your paid results could not be read');
	await expect(sheet.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
	await sheet.getByRole('button', { name: 'Close', exact: true }).click();
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		// The paid review may cache artwork, but it always reads the project before inspecting results.
		(
			window as unknown as { recoveryBlobAudit: { failProject: boolean } }
		).recoveryBlobAudit.failProject = false;
		s.ui.sheet = 'move';
	});
	await expect(sheet.getByRole('status')).toHaveText('Checking cached frames…');
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					(window as unknown as { recoveryBlobAudit: { ready: boolean } }).recoveryBlobAudit.ready
			)
		)
		.toBe(true);
	await page.evaluate(() =>
		(
			window as unknown as { recoveryBlobAudit: { release: () => void } }
		).recoveryBlobAudit.release()
	);
	await expect(sheet).toContainText(
		'Wait for the current joint checks to finish before recovering them.'
	);
	// Deliberately changed (soft gates): the queued sibling check is still live, so the paid-result review holds its choices
	// and says so, even though another check of that view was lost.
	await expect(sheet.getByRole('status')).toHaveText(
		'Some paid requests are still running at PixelLab. These choices unlock when they finish.'
	);
	await expect(sheet.getByRole('button', { name: 'Retry joint checks', exact: true })).toHaveCount(
		0
	);
	await page.evaluate(async () => {
		const dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath),
			statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath),
			qPath = '/src/lib/pixellab/queue.ts',
			q = await import(qPath);
		const row = await db.get('jobs', 'offline-joint-pending'),
			rec = await db.get('projects', s.doc.id);
		row.state = 'done';
		row.response = { keypoints: rec.manifest.rig.rest.west.keypoints };
		await db.put('jobs', row.id, row);
		await q.queue.load();
	});
	const diagnosis = await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p),
			c = '/src/studio/create.ts',
			create = await import(c);
		try {
			return await create.measurementRecoveryPlan(s.moving.projectId, s.moving.spec);
		} catch (e) {
			return String(e);
		}
	});
	expect(diagnosis).toMatchObject({ checks: 1, recordIds: ['offline-joint-lost'] });
	expect(diagnosis.checkHashes).toHaveLength(1);
	await expect(
		sheet.getByRole('button', { name: 'Retry joint checks', exact: true })
	).toBeVisible();
	const audited = await page.evaluate(
		() =>
			(window as unknown as { recoveryBlobAudit: { reads: number; stacks: string[] } })
				.recoveryBlobAudit
	);
	expect(audited.reads, audited.stacks.join('\n')).toBe(0);
	await expect(sheet).toContainText('Retry 1 unfinished joint check ·');
	await expect(sheet).toContainText('estimated 0.1 gens or $0.006');
	await expect(sheet).toContainText(
		'Unknown checks may already have charged; retrying can charge again'
	);
	await sheet.getByRole('button', { name: 'Retry joint checks', exact: true }).click();
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab' });
	await expect(connect).toBeVisible();
	await connect.getByRole('button', { name: 'Close', exact: true }).click();
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		s.ui.sheet = 'move';
	});
	await expect(
		sheet.getByRole('button', { name: 'Retry joint checks', exact: true })
	).toBeVisible();
	expect(
		await page.evaluate(
			() => (window as unknown as { recoveryBlobAudit: { reads: number } }).recoveryBlobAudit.reads
		)
	).toBe(0);
	await page.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (key === 'studio-move' && value.status === 'running')
				throw new Error('Offline consent storage blocked');
			return put.call(this, value, key);
		};
	});
	await sheet.getByRole('button', { name: 'Retry joint checks', exact: true }).click();
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('synthetic-measurement-recovery-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(sheet).toContainText('Offline consent storage blocked');
	const pending = await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		return { spec: s.moving.spec, projectId: s.moving.projectId };
	});
	expect(pending.projectId).toBe(original.projectId);
	expect(pending.spec).toMatchObject(original.spec);
	expect(pending.spec.measurementRecovery).toMatchObject({
		recordIds: ['offline-joint-lost'],
		checkHashes: diagnosis.checkHashes
	});
	expect(pending.spec.measurementRecovery.id).toMatch(/^[a-f0-9-]{36}$/);
	await sheet.getByRole('button', { name: 'Close', exact: true }).click();
	const currentRig = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const queuePath = '/src/lib/pixellab/queue.ts',
			q = await import(queuePath),
			replacePath = '/src/studio/replaceMove.ts',
			replace = await import(replacePath);
		const rec = await db.get('projects', s.doc.id);
		for (const id of ['offline-joint-lost', 'offline-joint-pending']) {
			const row = await db.get('jobs', id);
			row.state = 'done';
			row.response = { keypoints: rec.manifest.rig.rest.west.keypoints };
			delete row.error;
			await db.put('jobs', id, row);
		}
		rec.manifest.rig.pivot.x++; // Invalidate old consent without changing standing pixels or the cached requests.
		await db.put('projects', rec.id, rec);
		s.store.project = { ...s.store.project, manifest: rec.manifest };
		await q.queue.load();
		s.ui.sheet = 'move';
		return replace.moveRigVersion(rec);
	});
	// The completed cached slash frames touch the border, so reusing them as-is would fail the body checks.
	// The free choice is to review and keep them, never a paid retry.
	const keep = sheet.getByRole('button', { name: 'Keep frames', exact: true });
	await expect(keep).toBeVisible();
	await expect(sheet.getByRole('button', { name: 'Reuse cached frames', exact: true })).toHaveCount(
		0
	);
	await expect(sheet.getByRole('button', { name: 'Retry joint checks', exact: true })).toHaveCount(
		0
	);
	await expect(sheet.getByRole('button', { name: 'Discard', exact: true })).toBeVisible();
	await expect(sheet).toContainText(
		'Keep saves them as they are, body only, with no PixelLab request.'
	);
	await expect(sheet).toContainText('pixels touch the frame edge; look for a part that is cut off');
	await expect(sheet.getByRole('img', { name: /frame 1$/ })).toBeVisible();
	await expect(sheet).not.toContainText('Unknown checks may already have charged');
	await keep.click();
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const p = '/src/studio/state.svelte.ts',
					s = await import(p);
				return s.moving.spec?.measurementRecovery?.keep?.qaHash?.length;
			})
		)
		.toBe(64);
	await expect(sheet).toContainText('Offline consent storage blocked');
	const reused = await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		return s.moving.spec;
	});
	expect(reused).toMatchObject({ ...original.spec, items: [] });
	expect(reused.measurementRecovery).toMatchObject({
		recordIds: [],
		checkHashes: [],
		rigVersion: currentRig
	});
	expect(reused.measurementRecovery.keep.qaHash).toMatch(/^[a-f0-9]{64}$/);
	expect(reused.measurementRecovery.id).toMatch(/^[a-f0-9-]{36}$/);
	expect(reused.measurementRecovery.id).not.toBe(pending.spec.measurementRecovery.id);
	expect(reused.measurementRecovery.rigVersion).not.toBe(
		pending.spec.measurementRecovery.rigVersion
	);
	expect(
		await page.evaluate(
			() => (window as unknown as { recoveryBlobAudit: { reads: number } }).recoveryBlobAudit.reads
		)
	).toBe(0);
	expect(posts).toEqual([]);
	expect(errors).toEqual([]);
});

test('bounded body color correction discloses changed checks and equipment cost before durable consent', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (r) => {
		if (r.request().method() === 'GET' && new URL(r.request().url()).pathname.endsWith('/balance'))
			await r.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
					credits: { usd: 1 }
				}
			});
		else {
			// New move reads the linked character for free to learn which ready-made actions fit it.
			if (!(r.request().method() === 'GET' && /\/v2\/characters\/[^/]+$/.test(r.request().url())))
				posts.push(r.request().method());
			await r.abort();
		}
	});
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const fixture = await targetedRepairFixture(page);
	const original = await page.evaluate(async (itemId) => {
		const sPath = '/src/studio/state.svelte.ts',
			s = await import(sPath),
			dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const pPath = '/src/lib/store/project.ts',
			projectModule = await import(pPath),
			posePath = '/src/lib/rig/poses.ts',
			poses = await import(posePath);
		const clipPath = '/src/lib/rig/clips.ts',
			clips = await import(clipPath),
			cPath = '/src/studio/create.ts',
			create = await import(cPath);
		const qPath = '/src/lib/pixellab/queue.ts',
			q = await import(qPath),
			rPath = '/src/lib/pixellab/routes.ts',
			routes = await import(rPath);
		const pngPath = '/src/lib/image/png.ts',
			png = await import(pngPath),
			rawPath = '/src/lib/image/pngraw.ts',
			rawPng = await import(rawPath);
		const restImage = png.makeImg(64, 64);
		for (let y = 12; y < 60; y++)
			for (let x = 25; x < 39; x++) restImage.data.set([0, 0, 0, 255], (y * 64 + x) * 4);
		for (let i = 0; i < 8; i++)
			restImage.data.set([32 * i, 32 * i, 32 * i, 255], (13 * 64 + 25 + i) * 4);
		const rec = await db.get('projects', s.doc.id);
		rec.manifest.rig.rest.west.image =
			'sha256:' + (await db.putBlob(await rawPng.encodePngBytes(restImage)));
		await db.put('projects', s.doc.id, rec);
		const { project } = await projectModule.loadProject(s.doc.id),
			rig = rec.manifest.rig,
			rest = rig.rest.west,
			image = project.images.get(rest.image);
		const spec = {
			id: 'slash',
			action: 'slash',
			frames: 8,
			items: [itemId],
			seed: 421,
			replace: true,
			dirs: ['west'],
			poseStyle: 'visible-side-v1'
		};
		const keypoints = poses
			.authoredPoses(
				spec.action,
				poses.fromApi(rest.keypoints, rig.cell),
				'west',
				rig.cell.w,
				spec.poseStyle
			)
			.map((p: unknown) => poses.toApi(p, rig.cell));
		const req = clips.rawClip({
			first: await create.b64(image),
			rest: rest.keypoints,
			keypoints,
			description: rec.character.looks,
			action: 'slash, empty hands, no weapon, no props, no effects',
			dir: 'west',
			seed: spec.seed + 101,
			view: rig.view
		});
		const results = [];
		for (let i = 0; i < keypoints.length; i++) {
			const frame = { ...image, data: new Uint8ClampedArray(image.data) };
			frame.data.set([32 * i, 32 * i, 32 * i, 255], (14 * 64 + 25) * 4);
			for (let n = 0; n < 27; n++)
				frame.data.set([13, 5, 2, 255], ((20 + Math.floor(n / 14)) * 64 + 25 + (n % 14)) * 4);
			results.push({ label: String(i), sha: await db.putBlob(await rawPng.encodePngBytes(frame)) });
			const estimate = routes.routes.estimateSkeleton(routes.png(await create.b64(frame)));
			const row = {
				id: 'palette-original-check-' + i,
				tag: 'studio-rig',
				method: estimate.method,
				endpoint: estimate.path,
				...(await q.requestIdentity(estimate)),
				state: 'done',
				attempts: 1,
				nextAt: 0,
				createdAt: Date.now(),
				jobs: [],
				response: { keypoints: keypoints[i] },
				gens: 0.1,
				usd: 0
			};
			await db.put('jobs', row.id, row);
		}
		await db.put('jobs', 'palette-cached-body', {
			id: 'palette-cached-body',
			tag: 'studio-rig',
			method: req.method,
			endpoint: req.path,
			...(await q.requestIdentity(req)),
			state: 'done',
			attempts: 1,
			nextAt: 0,
			createdAt: Date.now(),
			jobs: [{ id: 'palette-offline-results', status: 'done', done: true, results }],
			gens: 3,
			usd: 0
		});
		await db.put('projects', 'studio-move', {
			id: 'studio-move',
			projectId: s.doc.id,
			spec,
			status: 'failed',
			error: 'Palette fit failed; existing body kept'
		});
		return { spec, projectId: s.doc.id };
	}, fixture.itemId);
	await reloadStudio(page);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await expect
		.poll(async () =>
			page.evaluate(async () => {
				const p = '/src/studio/state.svelte.ts',
					s = await import(p);
				return s.moving.error;
			})
		)
		.toBe('Palette fit failed; existing body kept');
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		s.ui.sheet = 'move';
	});
	const sheet = page.getByRole('dialog', { name: /^Redraw / });
	await expect(sheet).toContainText('Palette fit failed; existing body kept');
	const action = sheet.getByRole('button', { name: 'Match body colors', exact: true });
	await expect(action).toBeVisible();
	await expect(sheet).toContainText('Match 216 nearby color pixels');
	await expect(sheet).toContainText('8 cached West frames');
	await expect(sheet).toContainText('estimated 0.8 gens or $0.044');
	await expect(sheet).toContainText('estimated 3 additional gens');
	await expect(sheet).toContainText('Existing body views are kept if a check still fails');
	await action.click();
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab' });
	await connect.getByRole('button', { name: 'Close', exact: true }).click();
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		s.ui.sheet = 'move';
	});
	await expect(action).toBeVisible();
	await page.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (key === 'studio-move' && value.status === 'running')
				throw new Error('Color consent storage blocked');
			return put.call(this, value, key);
		};
	});
	await action.click();
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('synthetic-body-color-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(sheet).toContainText('Color consent storage blocked');
	const consent = await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		return s.moving.spec;
	});
	expect(consent).toMatchObject(original.spec);
	expect(consent.bodyPaletteRepair).toMatchObject({ version: 'near-rest-v1' });
	expect(consent.bodyPaletteRepair.checkHashes).toHaveLength(8);
	expect(new Set(consent.bodyPaletteRepair.checkHashes).size).toBe(8);
	expect(
		consent.bodyPaletteRepair.checkHashes.every((hash: string) => /^[a-f0-9]{64}$/.test(hash))
	).toBe(true);
	expect(consent.bodyPaletteRepair.id).toMatch(/^[a-f0-9-]{36}$/);
	expect(consent.measurementRecovery).toBeUndefined();
	await sheet.getByRole('button', { name: /^Generate again · ~[1-9]\d* gens$/ }).click();
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const p = '/src/studio/state.svelte.ts',
					s = await import(p);
				return s.moving.spec?.seed;
			})
		)
		.not.toBe(original.spec.seed);
	const fresh = await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		return s.moving.spec;
	});
	expect(fresh.seed).not.toBe(original.spec.seed);
	expect(fresh.bodyPaletteRepair).toBeUndefined();
	expect(fresh.measurementRecovery).toBeUndefined();
	expect(posts).toEqual([]);
	expect(errors).toEqual([]);
});

test('standing-first items quote standing and draw selected custom moves together', async ({
	page,
	context
}, info) => {
	await page.addInitScript(() => localStorage.setItem('pixeldoll.developerMode', '1'));
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (r) => {
		if (r.request().method() === 'GET' && new URL(r.request().url()).pathname.endsWith('/balance'))
			await r.fulfill({
				json: {
					subscription: {
						type: 'generations',
						status: 'active',
						plan: 'Tier 3',
						generations: 1000,
						total: 1000
					},
					credits: { usd: 0 }
				}
			});
		else {
			// The move window reads the linked character for free to learn which ready-made actions fit it.
			if (!(r.request().method() === 'GET' && /\/v2\/characters\/[^/]+$/.test(r.request().url())))
				posts.push(r.request().method());
			await r.abort();
		}
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		// Priced as posed on a separate body until Settings switches to drawing on the move frames below.
		localStorage.setItem(
			'pixeldoll.creation.moves',
			JSON.stringify({ model: 'skeleton-v3', frames: 'auto', itemDrawing: 'skeleton' })
		);
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const fixture = await targetedRepairFixture(page);
	// The copied Wizard hat is missing from Walk and has no standing design to generate it from.
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const walkWindow = page.locator('dialog.clip-window[open]');
	const walkCoverage = await openItemSection(walkWindow, 'Wardrobe items');
	await expect(walkCoverage).toContainText('5 of 6 items drawn');
	// The missing row says why it can't be drawn and offers a redraw; Generate items stays visible but disabled.
	const wizardRow = walkCoverage.getByRole('listitem').filter({ hasText: 'Wizard hat' });
	await expect(wizardRow).toContainText("Can't be drawn on moves yet");
	await expect(
		wizardRow.getByRole('button', { name: 'Make new version…', exact: true })
	).toBeVisible();
	await expect(walkCoverage.getByRole('button', { name: /^Generate items/ })).toBeDisabled();
	await page.keyboard.press('Escape');
	await expect(walkWindow).toHaveCount(0);
	await page.evaluate(async (id) => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts',
			s = await import(statePath),
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id),
			m = rec.manifest,
			item = m.items.find((i: { id: string }) => i.id === id);
		for (const a of m.rig.animations)
			if (a.id !== 'default') {
				const before = a.id,
					after = 'custom_' + before.replaceAll('-', '_');
				a.id = after;
				for (const it of m.items)
					for (const layer of it.layers)
						if (layer.cells?.[before]) {
							layer.cells[after] = layer.cells[before];
							delete layer.cells[before];
						}
			}
		for (const layer of item.layers) {
			layer.cells = { default: layer.cells.default };
			if (layer.cells.default) delete layer.cells.default.north;
		}
		item.standing = 'default';
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
		s.pick(id);
	}, fixture.itemId);
	await newItem(page, 'Main hand');
	const newSheet = creationPanel(page, 'New item');
	await newSheet
		.getByRole('textbox', { name: 'Describe the item', exact: true })
		.fill('a steel sword');
	await expect(newSheet).toContainText(
		'This makes the standing design. Once you like it, generate it for each move from the item’s details.'
	);
	await newSheet.getByRole('button', { name: /^Advanced/ }).click();
	await newSheet.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
	const peek = page.getByRole('dialog', { name: 'API calls', exact: true });
	await expect(peek.getByText('Dress standing views', { exact: false })).toBeVisible();
	await expect(peek.getByText('Pose equipment', { exact: false })).toHaveCount(0);
	await peek.getByRole('button', { name: 'Close API calls', exact: true }).click();
	// Back leaves at once: the typed prompt is kept for the session, not asked about.
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(newSheet).toHaveCount(0);
	// A saved move counts its drawn items and offers the missing ones together; Standing never needs it.
	await selectPlaybackClip(page, 'custom_walk');
	await equipmentMode(page, 'Moves');
	await expect(page.getByRole('button', { name: /^Custom walk preview/ })).toContainText(
		'0 of 6 items drawn'
	);
	const customWalkActions = page.getByRole('button', {
		name: 'More actions for Custom walk',
		exact: true
	});
	await customWalkActions.scrollIntoViewIfNeeded();
	// Rechecking the anchor after a layout change must reuse the row's gear eligibility.
	const anchorChecks = await customWalkActions.evaluate(async (trigger) => {
		const statePath = '/src/studio/state.svelte.ts';
		const catalogPath = '/src/studio/tips/catalog.svelte.ts';
		const { store } = await import(statePath);
		const { catalog } = await import(catalogPath);
		const tip = catalog.find(({ id }: { id: string }) => id === 'generate-items');
		const images = store.project.images as Map<string, unknown>;
		const get = images.get;
		let reads = 0;
		images.get = (key) => {
			reads++;
			return get.call(images, key);
		};
		try {
			const first = tip.anchor() === trigger;
			const planned = reads > 0;
			reads = 0;
			const second = tip.anchor() === trigger;
			return { first, planned, second, repeatedReads: reads };
		} finally {
			Reflect.deleteProperty(images, 'get');
		}
	});
	expect(anchorChecks).toEqual({ first: true, planned: true, second: true, repeatedReads: 0 });
	await page.evaluate(() => {
		const key = 'pixeldoll.tips';
		const saved: string[] = JSON.parse(localStorage.getItem(key) ?? '[]');
		const next = JSON.stringify(saved.filter((tip) => tip !== 'generate-items'));
		localStorage.setItem(key, next);
		window.dispatchEvent(new StorageEvent('storage', { key, newValue: next }));
	});
	await expect(page.getByRole('heading', { name: 'Fit gear to this move' })).toBeVisible();
	await expect(customWalkActions).toHaveAttribute('data-tip-revealed', '');
	await customWalkActions.click();
	await openClipTool(page, /^Generate items/);
	const picker = page.getByRole('dialog', { name: 'Generate items for Custom walk', exact: true });
	await expect(page.getByRole('heading', { name: 'Fit gear to this move' })).toHaveCount(0);
	const pickerRow = picker.locator('button[aria-pressed]').filter({ hasText: fixture.itemName });
	await expect(
		picker.locator('.model-trigger').filter({ hasText: 'Reuse the design · ~12 gens' })
	).toBeVisible();
	await expect(picker.getByRole('button', { name: 'Generate items', exact: true })).toBeDisabled();
	await pickerRow.click();
	const add = picker.locator('.checkpoint-primary');
	await expect(add).toContainText('~12 gens');
	await add.click();
	const pickerConnect = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	const pickerSubmit = pickerConnect.getByRole('button', { name: 'Connect', exact: true });
	await expect(pickerSubmit).toContainText('~12 gens');
	await expect(pickerSubmit).toHaveAccessibleDescription(
		new RegExp(`${fixture.itemName} · Custom walk.*12 gens`)
	);
	await pickerConnect.getByRole('button', { name: 'Close', exact: true }).click();
	await equipmentMode(page, 'States');
	const states = page.getByRole('searchbox', { name: 'Search states', exact: true });
	await page.locator('.panel-stack > .panel-list').evaluate((list) => {
		(list as HTMLElement).style.maxHeight = '40px';
	});
	await expect(states).toHaveAttribute('placeholder', 'Search (1)');
	await states.fill('nothing matches this');
	await expect(page.getByText('No matching states', { exact: true })).toBeVisible();
	await expect(states).toHaveAttribute('placeholder', 'Search (1)');
	await states.press('Escape');
	await page.getByRole('button', { name: 'More actions for Standing', exact: true }).click();
	await expect(page.getByRole('menuitem', { name: /^Rename/ })).toBeVisible();
	// Item drawing lives in the State's window, and Standing never needs it.
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const stateWindow = page.locator('dialog.clip-window[open]');
	await expect(stateWindow).toBeVisible();
	await expect(stateWindow.getByRole('button', { name: /^Generate items/ })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(stateWindow).toHaveCount(0);
	// Set to hide in moves without its frames (instead of following its hand), its tile dims there and asks instead of
	// switching Preview to Standing: draw it for this move, or wear it anyway.
	const itemDetails = await openItemDetails(page, fixture.itemName);
	await openItemSection(itemDetails, 'Moves & States');
	await itemDetails
		.getByRole('radiogroup', { name: 'When a move has no frames for this item', exact: true })
		.getByRole('radio', { name: 'Hide', exact: true })
		.check();
	await itemDetails.getByRole('button', { name: 'Close', exact: true }).click();
	await equipmentGroup(page, 'Main hand');
	const tile = page.locator(`[data-tile="${fixture.itemId}"]`);
	const choice = page.locator('#item-choice');
	await expect(tile).toHaveAttribute('aria-pressed', 'true');
	await expect(tile).toHaveAttribute('aria-haspopup', 'menu');
	await tile.click();
	await expect(tile).toHaveAttribute('aria-expanded', 'true');
	await choice.getByRole('menuitem', { name: 'Select…', exact: true }).click();
	const bulkEdit = page.getByRole('group', { name: 'Edit', exact: true });
	await expect(bulkEdit).toContainText('0 selected');
	await expect(tile).toHaveRole('checkbox');
	await bulkEdit.getByRole('button', { name: 'Done', exact: true }).click();
	const generateFor = choice.getByRole('menuitem', { name: /^Reuse the design · Custom walk/ });
	// The Enter that opens the menu repeats on its priced first row while held. Only a fresh press may ask to pay.
	await tile.focus();
	await page.keyboard.down('Enter');
	await expect(generateFor).toBeFocused();
	await expect(generateFor).toContainText('~12 gens');
	await page.keyboard.down('Enter');
	await page.keyboard.down('Enter');
	await page.keyboard.up('Enter');
	await expect(generateFor).toBeFocused();
	await expect(pickerSubmit).toHaveCount(0);
	await page.keyboard.press('Enter');
	await expect(pickerSubmit).toContainText('~12 gens');
	await expect(pickerSubmit).toHaveAccessibleDescription(
		new RegExp(`${fixture.itemName} · Custom walk.*12 gens`)
	);
	await pickerConnect.getByRole('button', { name: 'Close', exact: true }).click();
	// The Enter that closes a sheet gives focus back to the tile, which must wait for its own press too.
	await tile.focus();
	await page.keyboard.press('Enter');
	await expect(generateFor).toBeFocused();
	await choice.getByRole('menuitem', { name: /^Other ways/ }).press('Enter');
	await picker.getByRole('button', { name: 'Close', exact: true }).focus();
	await page.keyboard.down('Enter');
	await expect(picker).toHaveCount(0);
	await expect(tile).toBeFocused();
	await page.keyboard.down('Enter');
	await page.keyboard.down('Enter');
	await page.keyboard.up('Enter');
	await expect(tile).toHaveAttribute('aria-expanded', 'false');
	await expect(tile).toBeFocused();
	await tile.click();
	await choice.getByRole('menuitem', { name: 'Take off', exact: true }).click();
	await expect(tile).toHaveAttribute('aria-pressed', 'false');
	await expect(playbackPicker(page)).toHaveAttribute('value', 'custom_walk');
	await tile.click();
	// Wear names where Preview goes to show it.
	await choice.getByRole('menuitem', { name: 'Wear for Standing', exact: true }).click();
	await expect(tile).toHaveAttribute('aria-pressed', 'true');
	await expect(playbackPicker(page)).toHaveAttribute('value', 'default');
	await expect(tile).not.toHaveAttribute('aria-haspopup');
	// Items drawn on a saved move show on its row and their tiles, never as rows of their own.
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path),
			spec = { id: 'custom_walk', items: [id], frames: 4, seed: 1, itemsOnly: true };
		s.moving.projectId = s.doc.id;
		s.moving.progress = {
			step: 'items',
			done: 1,
			total: 4,
			recIds: [],
			items: { [id]: { done: 1, total: 4 } },
			item: id
		};
		s.moving.spec = spec;
		s.moving.queued = [{ projectId: s.doc.id, spec: { ...spec, id: 'custom_cross_punch' } }];
	}, fixture.itemId);
	await expect(tile).toHaveAccessibleName(/drawing for Custom walk, 25%/);
	await expect(tile).toContainText('25%');
	await equipmentMode(page, 'Moves');
	await expect(page.getByRole('button', { name: /^Custom walk preview/ })).toContainText(
		`Drawing ${fixture.itemName}`
	);
	await expect(page.getByRole('button', { name: /^Custom cross punch preview/ })).toContainText(
		'1 item queued'
	);
	await expect(
		page.getByRole('button', { name: new RegExp(` · ${fixture.itemName}`) })
	).toHaveCount(0);
	// The tab with the work carries a dot, red when its job failed; More only marks work the tabs do not show, with the
	// same 6px dot.
	const movesTab = page.locator('#customization-tab-moves'),
		statesTab = page.locator('#customization-tab-states'),
		more = page.getByRole('button', { name: 'More options', exact: true });
	const dot = (target: Locator, pseudo: string) =>
		target.evaluate((node, pseudo) => {
			const probe = document.createElement('i');
			probe.style.color = 'var(--bu-danger)';
			node.append(probe);
			const danger = getComputedStyle(probe).color;
			probe.remove();
			const owner = pseudo === 'label' ? node.querySelector('.bu-tab-label')! : node;
			const color = getComputedStyle(owner, '::after').backgroundColor;
			if (getComputedStyle(owner, '::after').content === 'none') return 'none';
			return color === danger ? 'red' : 'accent';
		}, pseudo);
	await expect(movesTab).toHaveAttribute('data-activity', 'busy');
	await expect(statesTab).not.toHaveAttribute('data-activity');
	await expect(more).not.toHaveAttribute('data-activity');
	expect(await dot(movesTab, 'label')).toBe('accent');
	await expect(movesTab).toHaveAccessibleDescription(
		'Work here is running, waiting or ready to review'
	);
	// Outside Preview, Moves and States are disabled, so their work moves to More's dot.
	await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	await expect(movesTab).not.toHaveAttribute('data-activity');
	await expect(more).toHaveAttribute('data-activity', 'busy');
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await equipmentMode(page, 'Moves');
	await expect(movesTab).toHaveAttribute('data-activity', 'busy');
	await expect(more).not.toHaveAttribute('data-activity');
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.moving.queued = [
			...s.moving.queued,
			{
				projectId: s.doc.id,
				spec: { id: 'default', items: [id], frames: 1, seed: 1, itemsOnly: true }
			}
		];
		s.moving.error = 'synthetic failure';
	}, fixture.itemId);
	await expect(statesTab).toHaveAttribute('data-activity', 'busy');
	await expect(movesTab).toHaveAttribute('data-activity', 'stopped');
	await expect(more).not.toHaveAttribute('data-activity');
	expect(await dot(movesTab, 'label')).toBe('red');
	expect(await dot(statesTab, 'label')).toBe('accent');
	await expect(movesTab).toHaveAccessibleDescription('Work here needs attention');
	// This character's item drafts mark Wardrobe (gold, red when one failed); another character's mark More instead.
	const wardrobeTab = page.locator('#customization-tab-wardrobe');
	const draft = (phase: string, own: boolean) =>
		page.evaluate(
			async ({ phase, own }) => {
				const path = '/src/studio/state.svelte.ts',
					s = await import(path);
				s.gens.splice(0, s.gens.length, {
					phase,
					status: '',
					draft: {
						rigId: own ? s.doc.id : 'another-character',
						spec: { id: 'dot-draft' },
						calls: []
					},
					input: { slot: 'head', name: 'Dot draft' }
				});
			},
			{ phase, own }
		);
	await draft('running', true);
	await expect(wardrobeTab).toHaveAttribute('data-activity', 'busy');
	expect(await dot(wardrobeTab, 'label')).toBe('accent');
	await expect(more).not.toHaveAttribute('data-activity');
	await draft('failed', true);
	await expect(wardrobeTab).toHaveAttribute('data-activity', 'stopped');
	expect(await dot(wardrobeTab, 'label')).toBe('red');
	await expect(more).not.toHaveAttribute('data-activity');
	await draft('running', false);
	await expect(wardrobeTab).not.toHaveAttribute('data-activity');
	await expect(more).toHaveAttribute('data-activity', 'busy');
	expect(await dot(more, 'button')).toBe('accent');
	const size = (target: Locator, pseudo: string) =>
		target.evaluate((node, pseudo) => {
			const after = getComputedStyle(
				pseudo === 'label' ? node.querySelector('.bu-tab-label')! : node,
				'::after'
			);
			return [after.width, after.height];
		}, pseudo);
	expect(await size(more, 'button')).toEqual(await size(movesTab, 'label'));
	await draft('failed', false);
	await expect(more).toHaveAttribute('data-activity', 'stopped');
	expect(await dot(more, 'button')).toBe('red');
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.gens.splice(0, s.gens.length);
	});
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.moving.queued = [];
		s.moving.spec = null;
		s.moving.progress = null;
		s.moving.error = '';
	});
	await expect(page.getByRole('button', { name: /^Custom walk preview/ })).toContainText(
		'0 of 6 items drawn'
	);
	await expect(movesTab).not.toHaveAttribute('data-activity');
	await expect(statesTab).not.toHaveAttribute('data-activity');
	await expect(more).not.toHaveAttribute('data-activity');
	expect(posts).toEqual([]);
	const coverage = page.getByRole('button', { name: /equipped items? needs? frames/ });
	await selectPlaybackClip(page, 'default');
	await page.getByRole('button', { name: 'Face north', exact: true }).click();
	await expect(coverage).toBeVisible();
	await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	// Live play names the hidden item in a toast, without buttons.
	await expect(
		page.locator('.stage-toast', { hasText: /1 item hidden: missing Standing/ })
	).toBeVisible();
	// Walking plays Custom walk: a new message, so it shows too.
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			experiencePath = '/src/studio/experience/state.svelte.ts',
			s = await import(statePath),
			e = await import(experiencePath);
		e.experience.liveRoles[s.doc.id] = { ...e.experience.liveRoles[s.doc.id], walk: 'custom_walk' };
	});
	const hiddenToast = page.locator('.stage-toast', {
		hasText: /items hidden: missing Custom walk/
	});
	await page.locator('.world-stage').focus();
	await page.keyboard.down('d');
	try {
		await expect(hiddenToast).toBeVisible();
	} finally {
		await page.keyboard.up('d');
	}
	await expect(page.locator('.stage-toast').getByRole('button')).toHaveCount(0);
	expect(posts).toEqual([]);
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await expect(coverage).toBeVisible();
	await page.setViewportSize({ width: 844, height: 390 });
	await selectPlaybackClip(page, 'custom_walk');
	await expect(coverage).toBeInViewport();
	await coverage.click();
	const gaps = page.locator('#preview-coverage');
	await expect(gaps).toContainText('Missing frames for Custom walk');
	// The notice fits the item in one tap at the Wardrobe's price, or opens every way to fit it.
	await expect(gaps.getByRole('button', { name: /Custom walk.*~12 gens$/ })).toBeVisible();
	await expect(gaps.getByRole('button', { name: /^Other ways/ })).toBeVisible();
	const missingItem = gaps.getByRole('button', { name: fixture.itemName, exact: true });
	await expect(missingItem).toBeInViewport();
	await missingItem.click();
	await page.setViewportSize({ width: 1440, height: 900 });
	const pane = page.locator('dialog.item-detail[open]');
	await openItemSection(pane, 'Moves & states');
	const walk = pane.getByRole('checkbox', { name: /^Custom walk/ });
	const punch = pane.getByRole('checkbox', { name: /^Custom cross punch/ });
	const draw = pane.getByRole('button', { name: /^Generate \d+ moves?/ });
	await expect(walk).toBeChecked();
	await expect(punch).not.toBeChecked();
	await expect(draw).toContainText('~12 gens');
	// Every move the item lacks is listed as missing, each with what it lacks.
	for (const move of ['Standing', 'Custom walk', 'Custom cross punch'])
		await expect(pane.locator('.clip-row[data-missing]').filter({ hasText: move })).toBeVisible();
	await expect(pane.locator('summary').getByText('3 incomplete', { exact: true })).toBeVisible();
	// Two moves need no Select all: each box adds to the one total on the button.
	await expect(pane.getByRole('button', { name: 'Select all', exact: true })).toHaveCount(0);
	await punch.check();
	await expect(draw).toContainText('~15 gens');
	await walk.uncheck();
	await punch.uncheck();
	await expect(pane.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();
	await expect(pane.locator('#item-missing-help')).toHaveText('Select a move to generate.');
	await walk.check();
	await punch.check();
	await draw.click();
	await page
		.getByRole('dialog', { name: 'Connect PixelLab', exact: true })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		(await import(path)).ui.sheet = 'item';
	});
	const peekCalls = async (endpoint: string, other: string) => {
		await pane.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
		const api = page.getByRole('dialog', { name: 'API calls', exact: true });
		await expect(api).toContainText(endpoint);
		await expect(api).not.toContainText(other);
		await api.getByRole('button', { name: 'Close API calls', exact: true }).click();
	};
	await openItemSection(pane, 'Moves & states');
	await peekCalls('/animate-with-skeleton-v3', '/edit-animation-v2');
	// Settings > Creation > Moves now draws items on the move's own frames: the open offer follows it.
	await page.evaluate(async () => {
		const path = '/src/studio/settingsDefaults.svelte.ts';
		localStorage.setItem(
			'pixeldoll.creation.moves',
			JSON.stringify({ model: 'skeleton-v3', frames: 'auto', itemDrawing: 'anchor' })
		);
		(await import(path)).noteCreationSettings();
	});
	await expect(pane.getByRole('button', { name: /^Generate \d+ moves?/ })).not.toContainText(
		'~12 gens'
	);
	await peekCalls('/inpaint-v3', '/animate-with-skeleton-v3');
	await punch.check();
	await draw.click();
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	await expect(
		connect.getByRole('button', { name: 'Connect', exact: true })
	).toHaveAccessibleDescription(
		new RegExp(`${fixture.itemName} · Custom walk and Custom cross punch.*gens`)
	);
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('synthetic-progressive-key');
	await page.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (key === 'studio-move' && value.status === 'running')
				throw new Error('Progressive scope captured before spending');
			return put.call(this, value, key);
		};
	});
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(page.getByRole('dialog', { name: /^Redraw on Custom / })).toContainText(
		'Progressive scope captured before spending'
	);
	const scope = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const { moving } = await import(path);
		return {
			current: moving.spec,
			queued: moving.queued.map((move: { spec: unknown }) => move.spec)
		};
	});
	expect(scope.current).toMatchObject({
		id: 'custom_walk',
		items: [fixture.itemId],
		itemsOnly: true,
		itemMethod: 'grid'
	});
	expect(scope.current.dirs).toEqual(['south']);
	expect(scope.queued).toMatchObject([
		...['east', 'north', 'west'].map((dir) => ({
			id: 'custom_walk',
			dirs: [dir],
			items: [fixture.itemId],
			itemsOnly: true,
			itemMethod: 'grid'
		})),
		{ id: 'custom_cross_punch', items: [fixture.itemId], itemsOnly: true, itemMethod: 'grid' }
	]);
	expect(posts).toEqual([]);
});

const seedMoveReview = (page: Page, seed: number, preset?: 'walk' | 'sprint') =>
	page.evaluate(
		async ({ seed, preset }) => {
			const statePath = '/src/studio/state.svelte.ts';
			const dbPath = '/src/lib/store/db.ts';
			const replacePath = '/src/studio/replaceMove.ts';
			const s = await import(statePath);
			const db = await import(dbPath);
			const { moveCandidateInput } = await import(replacePath);
			const rec = await db.get('projects', s.doc.id);
			const rig = rec.manifest.rig;
			const base = rec.manifest.items.find((item: { id: string }) => item.id === rig.baseItem);
			const animation = rig.animations.find((move: { id: string }) => move.id === 'walk');
			animation.frames[0].ms = 137;
			const cells = { ...base.layers[0].cells.walk };
			delete cells.west;
			const id = preset ?? 'walk';
			const newMove = id === 'sprint';
			const dirs = preset
				? rig.directions
						.filter((d: { mirrorOf?: string }) => !d.mirrorOf)
						.map((d: { id: string }) => d.id)
				: ['east'];
			const reviewed = { ...structuredClone(animation), id };
			if (preset)
				reviewed.sources = Object.fromEntries(
					dirs.map((dir: string) => [
						dir,
						{
							...reviewed.sources?.[dir],
							route: 'pixminimax',
							motion: `template-action:pixminimax:${id}`
						}
					])
				);
			rec.moveReviews = {
				[id]: {
					spec: {
						id,
						...(newMove ? { text: 'full sprinting' } : { action: 'walk' }),
						seed,
						replace: !newMove,
						reviewBeforePublish: true,
						items: [],
						animation: {
							model: 'pixminimax',
							loop: false,
							...(preset ? { templateAction: preset } : { frameCount: 8 })
						}
					},
					input: moveCandidateInput(rec, id),
					dirs,
					animation: reviewed,
					basePlayback: { loop: animation.loop, moveLoop: animation.moveLoop },
					cells,
					provenance: [],
					provenanceStart: base.provenance.length,
					anchors: {},
					skeletons: {},
					checks: {
						[`${id}/east`]: { feetDrift: 4, paletteFit: 1, border: 0, fails: [], warnings: [] }
					},
					warnings: ['walk/east: silhouette bottom differs up to 4 px from standing reference'],
					itemsBlocked: true
				}
			};
			if (seed === 76) animation.loop = animation.moveLoop = true;
			await db.put('projects', s.doc.id, rec);
		},
		{ seed, preset }
	);

test('regenerating a PixelLab preset keeps the action and model', async ({ page }, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page, true);
	await seedMoveReview(page, 78, 'walk');
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: /Walk Review move/ }).click();
	const review = page.getByRole('dialog', { name: 'Review move', exact: true });
	await review.getByRole('button', { name: 'Regenerate…', exact: true }).click();
	const replacement = page.getByRole('region', { name: /^Redraw / });
	// A redraw keeps its own move: Walk stays the fixed ready-made action, offered only as text to customize.
	await expect(replacement.getByRole('combobox', { name: 'Action' })).toHaveCount(0);
	await expect(replacement.locator('.action-summary > p').first()).toHaveText('Walk');
	await expect(
		replacement.getByRole('button', { name: 'Use as custom action', exact: true })
	).toBeVisible();
	await expect(replacement.getByRole('textbox', { name: 'Describe the replacement' })).toHaveCount(
		0
	);
	const model = modelPicker(replacement);
	if (!(await model.isVisible()))
		await replacement.getByRole('button', { name: /^Advanced/ }).click();
	await expect(model).toHaveAttribute('value', 'pixminimax');
	await expect(replacement.getByRole('button', { name: /^Replace Walk views/ })).toBeEnabled();

	await seedMoveReview(page, 79, 'sprint');
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	const sprintReview = page.getByRole('button', { name: /Full sprint Review move/ });
	await sprintReview.click();
	await review.getByRole('button', { name: 'Regenerate…', exact: true }).click();
	const replay = page.getByRole('region', { name: /^(New move|Redraw .+)$/ });
	await expect(replay.getByRole('combobox', { name: 'Action' })).toHaveValue('sprint');
	const generate = replay.getByRole('button', { name: /^Generate / });
	await expect(generate).toBeEnabled();
	await page.getByRole('button', { name: /^Back to / }).click();
	await sprintReview.click();
	await review.getByRole('button', { name: /^Review Skeleton V3/ }).click();
	await expect(generate).toBeEnabled();
	await expect(generate).toContainText(/gens/);
});

test('move review gates item selection and shows live estimates without spending', async ({
	page,
	context
}, info) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	const posts: string[] = [];
	await context.route('https://*.pixellab.ai/**', (route) => {
		if (route.request().method() === 'POST') posts.push(route.request().url());
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const fixture = await targetedRepairFixture(page, true);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const sheet = creationPanel(page, 'New move');
	await sheet
		.getByRole('textbox', { name: 'Describe the motion', exact: true })
		.fill('wave slowly');
	await expect(sheet.getByRole('checkbox')).toHaveCount(0);
	await expect(sheet.getByRole('button', { name: /^Generate / })).toBeEnabled();
	await page.getByRole('button', { name: /^Back to / }).click();
	const seedReview = (seed: number) =>
		page.evaluate(async (seed) => {
			const statePath = '/src/studio/state.svelte.ts';
			const dbPath = '/src/lib/store/db.ts';
			const replacePath = '/src/studio/replaceMove.ts';
			const s = await import(statePath);
			const db = await import(dbPath);
			const { moveCandidateInput } = await import(replacePath);
			const rec = await db.get('projects', s.doc.id);
			const rig = rec.manifest.rig;
			const base = rec.manifest.items.find((item: { id: string }) => item.id === rig.baseItem);
			const animation = rig.animations.find((move: { id: string }) => move.id === 'walk');
			animation.frames[0].ms = 137;
			const cells = { ...base.layers[0].cells.walk };
			delete cells.west;
			rec.moveReviews = {
				walk: {
					spec: {
						id: 'walk',
						action: 'walk',
						seed,
						replace: true,
						reviewBeforePublish: true,
						items: [],
						animation: { model: 'pixminimax', frameCount: 8, loop: false }
					},
					input: moveCandidateInput(rec, 'walk'),
					dirs: ['east'],
					animation: structuredClone(animation),
					basePlayback: { loop: animation.loop, moveLoop: animation.moveLoop },
					cells,
					provenance: [],
					provenanceStart: base.provenance.length,
					anchors: {},
					skeletons: {},
					checks: {
						'walk/east': { feetDrift: 4, paletteFit: 1, border: 0, fails: [], warnings: [] }
					},
					warnings: ['walk/east: silhouette bottom differs up to 4 px from standing reference'],
					itemsBlocked: true
				}
			};
			if (seed === 76) animation.loop = animation.moveLoop = true;
			await db.put('projects', s.doc.id, rec);
		}, seed);
	const savedPlayback = () =>
		page.evaluate(async () => {
			const statePath = '/src/studio/state.svelte.ts';
			const dbPath = '/src/lib/store/db.ts';
			const { doc } = await import(statePath);
			const { get } = await import(dbPath);
			const rec = await get('projects', doc.id);
			const { loop, moveLoop, frames } = rec.manifest.rig.animations.find(
				(move: { id: string }) => move.id === 'walk'
			);
			return { loop, moveLoop, firstMs: frames[0].ms };
		});
	await seedMoveReview(page, 75);
	await reloadStudio(page);
	// A finished move waiting for its review stays in Activity and opens from there.
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		(await import(statePath)).ui.sheet = 'activity';
	});
	const pendingWork = page
		.getByRole('dialog', { name: 'Activity', exact: true })
		.getByRole('region', { name: 'Pending work' });
	await expect(pendingWork.locator('li').filter({ hasText: /^Walk/ })).toContainText(
		'Ready to review'
	);
	// An item whose checks need a look, such as after a fit with item issues, is listed too, with Open.
	const needsLook = (on: boolean) =>
		page.evaluate(
			async ({ name, on }) => {
				const statePath = '/src/studio/state.svelte.ts';
				const s = await import(statePath);
				const w = window as unknown as { keptProject?: unknown };
				if (!on) {
					s.store.project = w.keptProject;
					return;
				}
				const project = (w.keptProject = s.store.project);
				s.store.project = {
					...project,
					manifest: {
						...project.manifest,
						items: project.manifest.items.map((item: { name: string; qa?: object }) =>
							item.name === name ? { ...item, qa: { ...item.qa, status: 'warn' } } : item
						)
					}
				};
			},
			{ name: fixture.itemName, on }
		);
	await needsLook(true);
	const lookRow = pendingWork.locator('li').filter({ hasText: fixture.itemName });
	await expect(lookRow).toContainText('Needs a look');
	await expect(lookRow.getByRole('button', { name: /^Open / })).toBeVisible();
	await needsLook(false);
	await pendingWork.getByRole('button', { name: /^Open Walk/ }).click();
	const review = page.getByRole('dialog', { name: 'Review move', exact: true });
	await expect(review).toBeVisible();
	await review.getByRole('button', { name: 'Close', exact: true }).click();
	await equipmentMode(page, 'Moves');
	// Like a saved move, the move waiting for review shows its frames in the row.
	await expect
		.poll(() =>
			page
				.getByRole('button', { name: /Walk Review move/ })
				.locator('.move-thumb canvas')
				.evaluate((canvas: HTMLCanvasElement) =>
					canvas
						.getContext('2d')!
						.getImageData(0, 0, canvas.width, canvas.height)
						.data.some((value, index) => index % 4 === 3 && value > 0)
				)
		)
		.toBe(true);
	await page.getByRole('button', { name: /Walk Review move/ }).click();
	await review.getByText('Quality notes', { exact: true }).click();
	await expect(review.getByText(/the feet are up to 4 px higher or lower/)).toBeVisible();
	await review.getByRole('button', { name: /^Review Skeleton V3.*~/ }).click();
	const retry = creationPanel(page, 'Redraw Walk');
	await expect(modelPicker(retry)).toHaveAttribute('value', 'skeleton-v3');
	await expect(retry.getByRole('switch', { name: 'Loop', exact: true })).not.toBeChecked();
	await expect(retry.getByRole('button', { name: /^Replace Walk views/ })).toContainText('~6 gens');
	await page.getByRole('button', { name: /^Back to / }).click();
	await page.getByRole('button', { name: /Walk Review move/ }).click();
	await expect(review.getByRole('button', { name: 'Replace move', exact: true })).toBeEnabled();
	await expect(review.getByRole('button', { name: new RegExp(fixture.itemName) })).toHaveCount(0);
	await review.getByRole('button', { name: 'Close', exact: true }).click();
	// A staged draft was drawn on this frame: Adjust frame waits for it instead of leaving it behind.
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const s = await import(path);
		s.ui.frameProject = s.doc.id;
		s.ui.sheet = 'adjustFrame';
	});
	const frame = page.getByRole('dialog', { name: 'Adjust frame', exact: true });
	await expect(frame).toContainText(
		'Save or discard the move waiting for review before adjusting the frame.'
	);
	await frame.getByRole('button', { name: 'Up', exact: true }).click();
	await expect(frame.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
	// The nudge is an unsaved edit, so leaving asks first.
	await page.keyboard.press('Escape');
	await page
		.getByRole('alertdialog', { name: 'Discard changes?', exact: true })
		.getByRole('button', { name: 'Discard', exact: true })
		.click();
	await expect(frame).toBeHidden();
	await page.getByRole('button', { name: /Walk Review move/ }).click();
	const compass = review.getByRole('group', { name: 'Directions', exact: true });
	const north = compass.getByRole('button', { name: 'North direction' });
	const east = compass.getByRole('button', { name: 'East direction' });
	const south = compass.getByRole('button', { name: 'South direction' });
	const west = compass.getByRole('button', { name: /West direction.*Mirrors East/ });
	await expect(east).toHaveAttribute('aria-pressed', 'true');
	await south.click();
	await east.click();
	await expect(south).toHaveAttribute('aria-pressed', 'false');
	await expect(east).toHaveAttribute('aria-pressed', 'true');
	const pixels = (direction: string) =>
		review
			.getByRole('img', { name: `Walk preview, ${direction}`, exact: true })
			.locator('canvas')
			.evaluate((canvas: HTMLCanvasElement) => ({
				width: canvas.width,
				data: Array.from(
					canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
				)
			}));
	await north.click();
	await expect(north).toHaveAttribute('aria-pressed', 'true');
	const retained = await pixels('North');
	expect(retained.data.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
	await east.click();
	const original = await pixels('East');
	await west.click();
	await expect(west).toHaveAttribute('aria-pressed', 'true');
	const mirrored = await pixels('West');
	expect(mirrored.width).toBe(original.width);
	expect(mirrored.data).not.toEqual(original.data);
	expect(
		mirrored.data.every((value, index) => {
			const row = Math.floor(index / (mirrored.width * 4));
			const column = Math.floor(index / 4) % mirrored.width;
			return (
				value ===
				original.data[(row * mirrored.width + mirrored.width - 1 - column) * 4 + (index % 4)]
			);
		})
	).toBe(true);
	await review.getByRole('button', { name: 'Next frame', exact: true }).click();
	await expect(review.getByText(/^Frame 2 of /)).toBeVisible();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const s = await import(path);
		s.moving.queued = [
			{ projectId: s.doc.id, spec: { id: 'idle', frames: 4, items: [], seed: 1 } }
		];
	});
	const replace = review.getByRole('button', { name: 'Replace move', exact: true });
	await expect(replace).toBeDisabled();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		(await import(path)).moving.queued = [];
	});
	await page.setViewportSize({ width: 320, height: 720 });
	await replace.click();
	const picker = page.getByRole('dialog', { name: 'Generate items', exact: true });
	const item = picker.locator('button[aria-pressed]').filter({ hasText: fixture.itemName });
	const animate = picker.locator('.checkpoint-primary');
	await expect(item).toHaveAttribute('aria-pressed', 'false');
	expect(await savedPlayback()).toEqual({ loop: false, moveLoop: false, firstMs: 137 });
	await expect(animate).toBeDisabled();
	const choice = modelPicker(picker);
	await expect(choice).toHaveAttribute('value', 'skeleton');
	await choice.open();
	await expect(choice.rows).toHaveCount(3);
	await expect(choice.rows.nth(0)).toHaveAccessibleName(
		/^Reuse the design, Skeleton V3, .*Recommended/
	);
	// A held weapon is redrawn around its hand with Inpaint V3, and cannot take the all-at-once sheet.
	await expect(choice.rows.nth(1)).toHaveAccessibleName(/^Redraw on this move, Inpaint V3, /);
	await expect(choice.rows.nth(2)).toHaveAccessibleName(
		/^Redraw all directions at once, Inpaint V3, /
	);
	await expect(choice.rows.nth(2)).toContainText(`Not possible for ${fixture.itemName}.`);
	await choice.selectOption('anchor');
	const method = item.locator('..').locator('.model-trigger');
	await expect(method).toContainText('Redraw on this move');
	await method.click();
	await picker.locator('.model-menu:popover-open [value="skeleton"]').click();
	await expect(method).toContainText('Reuse the design');
	const price = Number((await method.innerText()).match(/(\d+)\s+gens/)?.[1]);
	expect(price).toBeGreaterThan(0);
	await expect(item.locator('canvas')).toBeVisible();
	await item.press('Space');
	await expect(item).toHaveAttribute('aria-pressed', 'true');
	await expect(animate).toContainText('Add ' + fixture.itemName);
	await expect(animate).toContainText('~' + price + ' gens');
	await item.click();
	await expect(animate).toBeDisabled();
	await item.click();
	const handoff = await page.evaluate(async () => {
		const queuePath = '/src/lib/pixellab/queue.ts';
		const statePath = '/src/studio/state.svelte.ts';
		const { queue } = await import(queuePath);
		const { ui, cancelWaitingForTab } = await import(statePath);
		const role = queue.role;
		const requests: boolean[] = [];
		queue.role = 'follower';
		queue.requestHandoff = (want: boolean) => requests.push(want);
		try {
			const dialog = document.querySelector('dialog[open]')!;
			const button = (name: string) =>
				Array.from(dialog.querySelectorAll('button')).find(
					(button) =>
						button.textContent?.trim() === name || button.getAttribute('aria-label') === name
				)!;
			dialog.querySelector<HTMLButtonElement>('.checkpoint-primary')!.click();
			button('Close').click();
			return { requests: [...requests], waiting: ui.waitingForTab };
		} finally {
			cancelWaitingForTab();
			queue.role = role;
			Reflect.deleteProperty(queue, 'requestHandoff');
		}
	});
	expect(handoff).toEqual({ requests: [true, false], waiting: false });
	await expect(picker).not.toBeVisible();
	await expect(page.getByRole('button', { name: /Walk Review move/ })).toHaveCount(0);
	expect(posts).toEqual([]);
	await seedMoveReview(page, 76);
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: /Walk Review move/ }).click();
	await replace.click();
	await expect(picker).toBeVisible();
	expect(await savedPlayback()).toEqual({ loop: true, moveLoop: true, firstMs: 137 });
	// Items are optional: Not now spends nothing, and the move's own menu offers the same choice later.
	await expect(picker).toContainText(
		'You can generate items for Walk later from its menu in Moves.'
	);
	await picker.getByRole('button', { name: 'Not now', exact: true }).click();
	await expect(picker).toBeHidden();
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await openClipTool(page, /^Generate items/);
	const later = page.getByRole('dialog', { name: 'Generate items for Walk', exact: true });
	await later.locator('button[aria-pressed]').filter({ hasText: fixture.itemName }).click();
	await later.locator('.checkpoint-primary').click();
	await page
		.getByRole('dialog', { name: 'Connect PixelLab', exact: true })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	await seedMoveReview(page, 77);
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	const walkReview = page.getByRole('button', { name: /Walk Review move/ });
	await walkReview.click();
	await review.getByRole('button', { name: 'Regenerate…', exact: true }).click();
	const replacement = creationPanel(page, 'Redraw Walk');
	await expect(replacement.getByRole('switch', { name: 'Loop', exact: true })).not.toBeChecked();
	await page.getByRole('button', { name: /^Back to / }).click();
	await walkReview.click();
	await review.getByRole('button', { name: 'Discard draft', exact: true }).click();
	// Redraw opens on the kept input, which no longer regenerates the discarded draft.
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await openClipTool(page, /^Redraw/);
	await replacement.getByRole('button', { name: /^Replace Walk views/ }).click();
	const staleRegeneration = await page.evaluate(async () => {
		const path = '/src/studio/formDrafts.ts';
		return (await import(path)).formDrafts.move?.regeneration ?? null;
	});
	expect(staleRegeneration).toBeNull();
	await page
		.getByRole('dialog', { name: 'Connect PixelLab', exact: true })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	expect(posts).toEqual([]);
});

test('reviewed move animates a reassigned item and exports layered frames using offline artwork', async ({
	page,
	context
}, info) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const posts: string[] = [];
	let images: { type: string; base64: string }[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		if (request.method() === 'POST') posts.push(path);
		if (path === '/v2/animate-with-skeleton-v3')
			return route.fulfill({ json: { background_job_id: 'offline-helmet' } });
		if (path.endsWith('/offline-helmet'))
			return route.fulfill({ json: { status: 'completed', last_response: { images } } });
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'offline-move-smoke-key');
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page, true);
	images = await page.evaluate(async () => {
		const load = (path: string) => import(path);
		const { doc, moveItemToSlot } = await load('/src/studio/state.svelte.ts');
		const { loadProject } = await load('/src/lib/store/project.ts');
		const db = await load('/src/lib/store/db.ts');
		const { cellHash } = await load('/src/lib/rig/rig.ts');
		const { toChroma } = await load('/src/lib/image/chroma.ts');
		const { encodePngBytes } = await load('/src/lib/image/pngraw.ts');
		const { bytesToBase64 } = await load('/src/lib/image/png.ts');
		const { moveCandidateInput } = await load('/src/studio/replaceMove.ts');
		if (!(await moveItemToSlot('helmet_steel', 'face_acc')))
			throw new Error('Fixture item could not be reassigned');
		const { rec, project } = await loadProject(doc.id);
		const { rig, items } = rec.manifest;
		const body = items.find((item: { id: string }) => item.id === rig.baseItem);
		const helmet = items.find((item: { id: string }) => item.id === 'helmet_steel');
		const cells = { ...body.layers[0].cells.walk };
		delete cells.west;
		const artwork = cells.east.map((hash: string, index: number) => {
			const mannequin = toChroma(project.images.get(hash), 'green');
			const layer = project.images.get(helmet.layers[0].cells.walk.east[index]);
			if (layer.w !== mannequin.w || layer.h !== mannequin.h)
				throw new Error('Fixture sizes differ');
			for (let offset = 0; offset < layer.data.length; offset += 4)
				if (layer.data[offset + 3])
					mannequin.data.set(layer.data.subarray(offset, offset + 4), offset);
			return mannequin;
		});
		const dressing = await cellHash(artwork[0]);
		await db.put('blobs', dressing.slice(7), new Blob([await encodePngBytes(artwork[0])]));
		Object.assign(helmet, { route: 'skeleton-pose', key: 'green', dressed: { east: dressing } });
		const animation = rig.animations.find((move: { id: string }) => move.id === 'walk');
		const basePlayback = { loop: animation.loop, moveLoop: animation.moveLoop };
		rec.moveReviews = {
			walk: {
				spec: {
					id: 'walk',
					seed: 812,
					replace: true,
					reviewBeforePublish: true,
					items: [],
					animation: { model: 'skeleton-v3', loop: false }
				},
				input: moveCandidateInput(rec, 'walk'),
				dirs: ['east'],
				animation,
				basePlayback,
				cells,
				provenance: [],
				provenanceStart: body.provenance.length,
				anchors: {},
				skeletons: {},
				checks: {},
				warnings: []
			}
		};
		await db.put('projects', doc.id, rec);
		return Promise.all(
			artwork.map(async (frame: unknown) => ({
				type: 'base64',
				base64: bytesToBase64(await encodePngBytes(frame))
			}))
		);
	});
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: /Walk Review move/ }).click();
	await page.getByRole('button', { name: 'Replace move', exact: true }).click();
	const items = page.getByRole('dialog', { name: 'Generate items' });
	const helmet = items.locator('button[aria-pressed]').filter({ hasText: /Steel helmet/i });
	await expect(helmet).toHaveAttribute('aria-pressed', 'false');
	expect(
		await page.evaluate(async () => {
			const statePath = '/src/studio/state.svelte.ts';
			const dbPath = '/src/lib/store/db.ts';
			const { doc } = await import(statePath);
			const { get } = await import(dbPath);
			const rec = await get('projects', doc.id);
			return rec.manifest.rig.animations.find((move: { id: string }) => move.id === 'walk')
				.moveLoop;
		})
	).toBe(false);
	expect(posts).toEqual([]);
	await helmet.click();
	await items.getByRole('button', { name: /^Add Steel helmet/i }).click();
	await page
		.getByRole('dialog', { name: 'Adding items to Walk', exact: true })
		.getByRole('button', { name: 'Done', exact: true })
		.click({ timeout: 30_000 });
	expect(posts).toEqual(['/v2/animate-with-skeleton-v3']);
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Export', exact: true });
	await sheet.getByRole('radio', { name: /PNG \+ JSON/ }).click();
	const download = page.waitForEvent('download');
	await sheet.getByRole('button', { name: /^Download ZIP/ }).click();
	const entries = await unzip(new Uint8Array(readFileSync((await (await download).path())!)));
	const manifestEntry = entries.get('manifest.json');
	expect(manifestEntry).toBeDefined();
	const manifest: Manifest = JSON.parse(new TextDecoder().decode(manifestEntry));
	expect(manifest.rig.animations.find((move) => move.id === 'walk')).toMatchObject({
		loop: false,
		cells: 8
	});
	const exportedHelmet = manifest.items.find((item) => item.id === 'steel_helmet');
	expect(exportedHelmet?.slot).toBe('face');
	expect(exportedHelmet?.coverage).toEqual(
		expect.arrayContaining(images.map((_, index) => `walk/east/${index}`))
	);
	const layer = exportedHelmet!.layers[0];
	const helmetSheet = layer.sheets?.walk;
	expect(helmetSheet).toBeDefined();
	const spriteSheet = await decodePngBytes(entries.get(helmetSheet!)!);
	const { w: cellWidth, h: cellHeight } = layer.cell ?? manifest.rig.cell;
	const east = manifest.rig.directions.findIndex((direction) => direction.id === 'east');
	for (let frame = 0; frame < 8; frame++) {
		const hasPixels = Array.from({ length: cellHeight }, (_, row) => {
			const offset = ((east * cellHeight + row) * spriteSheet.w + frame * cellWidth) * 4;
			return spriteSheet.data.subarray(offset, offset + cellWidth * 4);
		}).some((row) => row.some((value, index) => index % 4 === 3 && value > 0));
		expect(hasPixels, `helmet east frame ${frame} has visible pixels`).toBe(true);
	}
	expect(errors).toEqual([]);
});

test('draft retry prices a fresh item plan rather than historical grid fallbacks and stops when pricing is unavailable', async ({
	page,
	context
}, info) => {
	await page.addInitScript(() => localStorage.setItem('pixeldoll.developerMode', '1'));
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (r) => {
		requests.push(r.request().method());
		return r.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await targetedRepairFixture(page);
	const expected = await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p),
			routePath = '/src/studio/itemRoute.ts',
			route = await import(routePath);
		const projectPath = '/src/lib/store/project.ts',
			projectModule = await import(projectPath);
		await s.loadGens();
		const ctx = await projectModule.loadProject(s.doc.id),
			input = { name: 'Fresh retry price', slot: 'main_hand', prompt: 'a steel sword' };
		const draft = route.itemRoute.draft(ctx, input, []);
		draft.calls = [
			{
				kind: 'grid',
				cells: Array.from({ length: 8 }, (_, i) => 'walk/west/' + i),
				seed: 1,
				old: [],
				rerolls: 2
			}
		];
		s.gens.push({
			draft,
			input,
			phase: 'failed',
			status: 'Stopped',
			error: 'Synthetic completed fallback failed review'
		});
		s.ui.selected = 'gen:' + draft.spec.id;
		return route.itemRoute.plan(ctx.rec.manifest.rig, ctx, input).gens;
	});
	await equipmentGroup(page, 'Main hand');
	await reviewSelectedDraft(page);
	const panel = page.locator('.gen'),
		retry = panel.getByRole('button', { name: /^Generate again/ });
	expect(expected).toBe(10); // only four padded standing references; walking frames are a separate purchase now
	await expect(retry).toBeEnabled();
	await expect(page.getByRole('dialog', { name: 'Item review', exact: true })).toBeVisible();
	await expect(page.locator('.equipment-scroll .gen')).toHaveCount(0);
	await page
		.getByRole('dialog', { name: 'Item review', exact: true })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	// Wardrobe carries the stopped draft's warning dot (More leaves it to the tab); Activity in More lists the draft that
	// holds its slot and opens its review.
	await expect(page.locator('#customization-tab-wardrobe')).toHaveAttribute(
		'data-activity',
		'stopped'
	);
	const more = page.locator('.experience-header [popovertarget="experience-options"]');
	await expect(more).not.toHaveAttribute('data-activity');
	const disclosure = page.locator('#customization-toggle');
	await disclosure.click();
	await expect(more).toHaveAttribute('data-activity', 'stopped');
	await disclosure.click();
	await expect(more).not.toHaveAttribute('data-activity');
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page
		.locator('#experience-options')
		.getByRole('button', { name: /^Activity/ })
		.click();
	const activity = page.getByRole('dialog', { name: 'Activity', exact: true });
	await expect(activity.getByText('Needs attention', { exact: true })).toBeVisible();
	await activity.getByRole('button', { name: /^Open Fresh retry price · / }).click();
	await page
		.getByRole('dialog', { name: 'Item review', exact: true })
		.getByRole('button', { name: 'Close', exact: true })
		.click();
	await equipmentGroup(page, 'Off hand');
	await expect(section(page, 'Off hand').locator('.gen')).toHaveCount(0);
	await equipmentGroup(page, 'Main hand');
	await reviewSelectedDraft(page);
	await expect(page.locator('.gen')).toHaveCount(1);
	await expect(retry).toBeEnabled();
	await expect(retry).toHaveText(`Generate again ~${expected} gens`);
	await page
		.getByRole('dialog', { name: 'Item review', exact: true })
		.locator('.sheet-head')
		.getByRole('button', { name: 'Inspect API calls', exact: true })
		.click();
	const retryPeek = page.getByRole('dialog', { name: 'API calls', exact: true });
	await retryPeek.locator('.scope-toggle').nth(1).click();
	await expect(retryPeek.getByText('Dress standing views', { exact: false })).toBeVisible();
	await expect(retryPeek.getByText('Dress frozen frames', { exact: false })).toHaveCount(0);
	await retryPeek.getByRole('button', { name: 'Close API calls', exact: true }).click();
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		const g = s.gens.find(
			(g: { draft: { spec: { id: string } } }) => 'gen:' + g.draft.spec.id === s.ui.selected
		);
		g.draft.calls.push({
			kind: 'grid',
			cells: Array.from({ length: 15 }, (_, i) => 'walk/east/' + i),
			seed: 2,
			old: [],
			rerolls: 2
		});
	});
	await expect(retry).toHaveText(`Generate again ~${expected} gens`);
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		s.gens.find(
			(g: { draft: { spec: { id: string } } }) => 'gen:' + g.draft.spec.id === s.ui.selected
		).draft.rigId = 'rig-unavailable-retry-price';
	});
	await expect(panel).toContainText(
		'Could not estimate this retry. Reopen the character and try again.'
	);
	await expect(retry).toBeDisabled();
	expect(requests).toEqual([]);
});

async function freePaletteFixture(page: Page) {
	const fixture = await targetedRepairFixture(page);
	await oversizedItemFixture(page, fixture.itemId);
	const before = await page.evaluate(
		async ({ id }) => {
			const p = '/src/studio/state.svelte.ts',
				s = await import(p),
				dbPath = '/src/lib/store/db.ts',
				db = await import(dbPath);
			const pngPath = '/src/lib/image/png.ts',
				png = await import(pngPath),
				rawPath = '/src/lib/image/pngraw.ts',
				raw = await import(rawPath),
				rigPath = '/src/lib/rig/rig.ts',
				rig = await import(rigPath);
			const rec = await db.get('projects', s.doc.id),
				item = rec.manifest.items.find((it: { id: string }) => it.id === id),
				metalId = id + '-fixed-metal';
			const materials = [
				{
					id: metalId,
					owner: id,
					label: 'Metal',
					ramp: ['#808080', '#c0c0c0'],
					variants: { azure: ['#2255aa', '#77aaff'] }
				},
				{ id: id + '-fixed-outline', owner: id, label: 'Outline', ramp: ['#101010'], variants: {} }
			];
			rec.manifest.materials = [
				...rec.manifest.materials.filter((m: { owner: string }) => m.owner !== id),
				...materials
			];
			item.materials = materials.map((m) => m.id);
			item.status = 'accepted';
			item.baseHash = rec.manifest.rig.baseHash;
			item.designWarnings = ['D1 keyframe rest/west/0: gray smudges'];
			if (item.qa) item.qa.status = 'warn';
			const image = png.makeImg(96, 96);
			for (const [offset, rgb] of [
				[0, [133, 133, 133]],
				[1, [240, 240, 240]],
				[2, [192, 128, 96]],
				[3, [16, 16, 16]]
			] as [number, number[]][])
				image.data.set([...rgb, 255], (40 * 96 + 40 + offset) * 4);
			const hash = await rig.cellHash(image);
			await db.put('blobs', hash.slice(7), new Blob([await raw.encodePngBytes(image)]));
			for (const layer of item.layers)
				layer.cells.walk.west = Array.from({ length: 8 }, () => null);
			item.layers[0].cells.walk.west[0] = hash;
			item.layers[0].cells.walk.west[1] = hash;
			await db.put('projects', s.doc.id, rec);
			await s.openProject(s.doc.id);
			s.ui.anim = 'walk';
			s.ui.dir = 'west';
			s.ui.frame = 0;
			s.ui.playing = false;
			s.pick(id);
			s.setVariant(metalId, 'azure');
			await s.flushSave();
			const saved = await db.get('projects', s.doc.id),
				savedItem = saved.manifest.items.find((it: { id: string }) => it.id === id);
			const unscoped = structuredClone(savedItem.layers);
			for (const layer of unscoped) delete layer.cells.walk.west;
			return {
				projectId: s.doc.id,
				metalId,
				materials: saved.manifest.materials,
				presets: saved.manifest.presets,
				variants: s.doc.variants,
				qa: savedItem.qa,
				warnings: savedItem.designWarnings,
				provenance: savedItem.provenance,
				rig: saved.manifest.rig,
				unscoped,
				sourceHash: hash
			};
		},
		{ id: fixture.itemId }
	);
	const diagnosis = await page.evaluate(async (id) => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p),
			r = '/src/lib/items/run.ts',
			run = await import(r);
		try {
			return await run.itemPaletteRepairPlan(s.doc.id, id, 'walk', 'west');
		} catch (e) {
			return String(e);
		}
	}, fixture.itemId);
	expect(diagnosis).toMatchObject({ changedPixels: 2, changedFrames: [0, 1], unmatchedPixels: 2 });
	return { ...fixture, ...before };
}

for (const changed of ['item', 'rig'] as const)
	test(`free item color matching refuses a stale ${changed} review without changing any pixels`, async ({
		page,
		context
	}, info) => {
		const requests: string[] = [];
		await context.route('https://api.pixellab.ai/**', (r) => {
			requests.push(r.request().method());
			return r.abort();
		});
		await page.addInitScript(() => {
			localStorage.setItem('pixeldoll.agentKey', 'off');
			localStorage.setItem(
				'pixeldoll.tips',
				'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
			);
			localStorage.setItem('pixeldoll.visited', '1');
		});
		await openStudio(
			page,
			info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
		);
		const fixture = await freePaletteFixture(page),
			pane = await selectedItemDetails(page);
		await openItemSection(pane, 'Quality');
		await page.evaluate(async () => {
			const path = '/src/lib/i18n.ts',
				i18n = await import(path);
			await i18n.selectLanguage('fr');
		});
		const action = pane.getByRole('button', {
			name: /^Harmoniser les couleurs de la vue \S+$/
		});
		await expect(action).toBeVisible();
		await page.evaluate(
			async ({ id, changed }) => {
				const p = '/src/studio/state.svelte.ts',
					s = await import(p),
					dbPath = '/src/lib/store/db.ts',
					db = await import(dbPath),
					rec = await db.get('projects', s.doc.id);
				if (changed === 'item')
					rec.manifest.items.find((it: { id: string }) => it.id === id).prompt +=
						', changed after preview';
				else rec.manifest.rig.view = rec.manifest.rig.view === 'side' ? 'low top-down' : 'side';
				await db.put('projects', s.doc.id, rec);
			},
			{ id: fixture.itemId, changed }
		);
		await context.setOffline(true);
		await action.click();
		await expect(pane).toContainText(
			'Cet équipement ou ses couleurs ont changé. Vérifiez de nouveau la mise en correspondance des couleurs.'
		);
		const saved = await page.evaluate(async (id) => {
			const p = '/src/studio/state.svelte.ts',
				s = await import(p),
				dbPath = '/src/lib/store/db.ts',
				db = await import(dbPath),
				rec = await db.get('projects', s.doc.id),
				it = rec.manifest.items.find((i: { id: string }) => i.id === id);
			return { hash: it.layers[0].cells.walk.west[0], audit: it.paletteRepairs };
		}, fixture.itemId);
		expect(saved.hash).toBe(fixture.sourceHash);
		expect(saved.audit).toBeUndefined();
		expect(requests).toEqual([]);
	});

// ---- Per-tile item menu (docs/design/2026-11-11-ui-refinement/ui-lab-7.html) and Wardrobe placement ----

async function editableCopy(page: Page, url = '/#/', seenTips: readonly string[] = []) {
	await page.addInitScript((extra) => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			JSON.stringify([
				'add-item',
				'add-move',
				'add-state',
				'customize',
				'export',
				'gear',
				'generate-items',
				'new-character',
				'pixellab',
				...extra
			])
		);
		localStorage.setItem('pixeldoll.visited', '1');
	}, seenTips);
	await openStudio(page, url);
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	await page.getByRole('textbox', { name: 'Describe the item', exact: true }).waitFor();
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(creationPanel(page, 'New item')).toHaveCount(0);
	await expect(page.getByRole('dialog')).toHaveCount(0);
}
const itemMenu = (page: Page) => page.locator('#item-menu');

test('stowed look: a held item adds one for the estimate shown, then removes it', async ({
	page,
	context
}, info) => {
	const drawing = await mockStowDrawing(context);
	// The dev server, so the page can copy the demo through the state module.
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		await (await import(statePath)).copyDemo();
	});
	let details = await openItemDetails(page, 'Steel longsword');
	let section = details.locator('details.window-section').filter({ hasText: 'Stowed look' });
	await section.locator('summary').click();
	await expect(section.locator('summary')).toContainText('Hidden when put away');
	const add = section.getByRole('button', { name: /^Add sheathed look/ });
	await expect(add).toContainText(/~\d+ gens/);
	expect(drawing.posts).toEqual([]);
	await add.click();
	// Reloading while PixelLab draws loses nothing: the look is finished from the same request.
	await expect.poll(() => drawing.polls).toBeGreaterThan(0);
	await reloadStudio(page);
	details = await openItemDetails(page, 'Steel longsword');
	section = details.locator('details.window-section').filter({ hasText: 'Stowed look' });
	await section.locator('summary').click();
	await expect(section.locator('summary')).toContainText('Drawing');
	await drawing.finish();
	await expect(section.locator('.facing-strip canvas').first()).toBeVisible();
	// One call draws the item; every facing is baked from it.
	expect(drawing.posts).toEqual(['/v2/edit-image-pro-flash']);
	await expect.poll(() => section.locator('.facing-strip canvas').count()).toBeGreaterThan(1);
	const sent = drawing.posts.length;
	// The look is saved with the character: it is there after a reload.
	await reloadStudio(page);
	details = await openItemDetails(page, 'Steel longsword');
	section = details.locator('details.window-section').filter({ hasText: 'Stowed look' });
	await section.locator('summary').click();
	const facings = section.locator('.facing-strip canvas');
	await expect(facings.first()).toBeVisible();
	// The strip opens the image editor on the stowed look, starting on the facing pressed; a saved edit stays and Undo
	// restores it.
	const tiles = section.getByRole('button', { name: /^Edit sheathed look, facing / });
	const tile = tiles.first();
	const editor = page.getByRole('dialog', { name: /^Image editor/ }).locator('pixiful-editor');
	const readTarget = () =>
		editor.evaluate(async (node) => {
			const controller = await (node as import('pixiful').PixelEditorElement).getController();
			const { layers, target } = controller.getState();
			return {
				layer: layers.find(({ id }) => id === target.layerId)?.name,
				data: controller.readCel(target)?.data.toString()
			};
		});
	const close = editor.getByRole('button', { name: 'Close Pixiful', exact: true });
	await tiles.nth(1).click();
	const facingPicker = editor.getByRole('combobox', { name: 'Facing' });
	await expect(facingPicker).toHaveValue(/"east"]$/);
	await close.click();
	await tile.click();
	await expect(facingPicker).toHaveValue(/"south"]$/);
	const original = await readTarget();
	expect(original.layer).toBe('Steel longsword · Stowed look · Behind Body');
	const canvas = editor.getByRole('application');
	await canvas.press('Enter');
	await canvas.press('Enter');
	await expect.poll(async () => (await readTarget()).data).not.toBe(original.data);
	const painted = await readTarget();
	const save = editor.getByRole('button', { name: 'Save', exact: true });
	await save.click();
	await expect(save).toHaveAccessibleDescription(/Saved to/);
	await close.click();
	await tile.click();
	await expect.poll(readTarget).toEqual(painted);
	await close.click();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'Undo Frame edit', exact: true }).click();
	details = await openItemDetails(page, 'Steel longsword');
	section = details.locator('details.window-section').filter({ hasText: 'Stowed look' });
	await section.locator('summary').click();
	await tile.click();
	await expect.poll(readTarget).toEqual(original);
	await close.click();
	// Kept in the hand, the look waits and nothing is offered for sale; turned off, it is back.
	const keepInHand = section.getByRole('switch', { name: 'Keep in hand', exact: true });
	await keepInHand.click();
	await expect(section.locator('summary')).toContainText('Stays in hand');
	await expect(section).toContainText('Its sheathed look is saved.');
	await expect(facings).toHaveCount(0);
	await expect(section.getByRole('button')).toHaveCount(0);
	await keepInHand.click();
	await expect(facings.first()).toBeVisible();
	await expect(section.getByRole('button', { name: /^Redraw/ })).toContainText(/~\d+ gens/);
	await section.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(section.getByRole('button', { name: /^Add sheathed look/ })).toBeVisible();
	await expect(facings).toHaveCount(0);
	// Nothing is ever resent on its own.
	expect(drawing.posts).toHaveLength(sent);
});

for (const kind of ['outfit', 'move'] as const) {
	test(`${kind} actions share mouse, keyboard and touch menus, download scoped ZIPs, and delete safely`, async ({
		page
	}) => {
		await editableCopy(page);
		await equipmentMode(page, kind === 'outfit' ? 'Outfits' : 'Moves');
		let name = 'Saved menu look';
		if (kind === 'outfit') {
			await equipmentGroup(page, 'Head');
			await section(page, 'Head')
				.getByRole('button', { name: /^Wizard hat(,|$)/ })
				.click();
			await equipmentMode(page, 'Outfits');
			const saveLook = page.getByRole('button', { name: 'Save current look', exact: true });
			const outfitName = page.getByRole('textbox', { name: 'Outfit name' });
			await saveLook.click();
			await outfitName.press('Escape');
			await expect(outfitName).toHaveCount(0);
			await expect(saveLook).toBeFocused();
			await saveLook.click();
			await outfitName.fill(name);
			await page.getByRole('button', { name: 'Save', exact: true }).click();
		} else name = 'Walk';
		const row =
			kind === 'outfit'
				? page.locator('.outfits .character-entry').filter({ hasText: name })
				: page.locator('.move-list .character-entry').filter({
						has: page.getByRole('button', { name: `More actions for ${name}`, exact: true })
					});
		const choice = row.locator('button').first();
		const trigger = row.getByRole('button', { name: `More actions for ${name}`, exact: true });
		// Desktop keeps the ⋮ out of sight until the row is hovered.
		await page.mouse.move(0, 0);
		await expect(trigger).toHaveCSS('opacity', '0');
		await choice.hover();
		await expect(trigger).toHaveCSS('opacity', '1');
		await page.mouse.move(0, 0);
		await expect(trigger).toHaveCSS('opacity', '0');
		const menu = page.getByRole('menu', { name: `Actions for ${name}`, exact: true });
		if (kind === 'outfit') {
			await expect(choice).toHaveAttribute('aria-pressed', 'true');
			const move = playbackPicker(page);
			const pause = page.getByRole('button', { name: 'Pause', exact: true });
			if (await pause.isVisible()) await pause.click();
			const stage = () =>
				page
					.locator('.world-actors')
					.evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());
			await selectPlaybackClip(page, 'default');
			const warning = page.getByRole('button', { name: /equipped items? needs? frames/ });
			await expect(warning).toBeHidden();
			const dressedDefault = await stage();
			await selectPlaybackClip(page, 'cross-punch');
			await expect(warning).toBeVisible();
			await expect.poll(stage).not.toBe(dressedDefault);
			await choice.click();
			await expect(move).toHaveAttribute('value', 'default');
			await expect(warning).toBeHidden();
			await expect.poll(stage).toBe(dressedDefault);
			await equipmentGroup(page, 'Head');
			await section(page, 'Head').getByRole('button', { name: 'Empty head', exact: true }).click();
			await selectPlaybackClip(page, 'walk');
			await equipmentMode(page, 'Outfits');
			await expect(choice).toHaveAttribute('aria-pressed', 'false');
			await choice.click();
			await expect(move).toHaveAttribute('value', 'default');
			await expect(choice).toHaveAttribute('aria-pressed', 'true');
			await expect.poll(stage).toBe(dressedDefault);
			await equipmentGroup(page, 'Head');
			await section(page, 'Head').getByRole('button', { name: 'Empty head', exact: true }).click();
			await equipmentMode(page, 'Outfits');
			await expect(choice).toHaveAttribute('aria-pressed', 'false');
		} else {
			await page.locator('.move-row').filter({ hasText: 'Cross punch' }).click();
			await expect(choice).toHaveAttribute('aria-pressed', 'false');
		}
		await trigger.click();
		await expect(menu).toBeVisible();
		await expect(trigger).toHaveAttribute('aria-expanded', 'true');
		// Moves group opening, copying, organizing and trash actions. Outfits only separate trash.
		await expect(menu.locator('hr')).toHaveCount(kind === 'outfit' ? 1 : 3);
		if (kind === 'move')
			await expect(
				menu.getByRole('menuitem', { name: 'Make copy with new motion…', exact: true })
			).toBeVisible();
		// The first action takes focus: View and edit for a move (as for characters and items), Rename for an outfit.
		await expect(
			menu.getByRole('menuitem', {
				name: kind === 'outfit' ? 'Rename…' : 'View and edit…',
				exact: true
			})
		).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(trigger).toBeFocused();
		await choice.click({ button: 'right' });
		await expect(menu).toBeVisible();
		await page.keyboard.press('Escape');
		await choice.focus();
		await page.keyboard.press('Shift+F10');
		await expect(menu).toBeVisible();
		await page.keyboard.press('Escape');
		const originalViewport = page.viewportSize()!;
		const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme);
		for (const theme of ['dark', 'light']) {
			await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
			for (const viewport of [{ width: 390, height: 844 }, originalViewport]) {
				await page.setViewportSize(viewport);
				await equipmentMode(page, kind === 'outfit' ? 'Outfits' : 'Moves');
				await trigger.click();
				await expect(menu).toBeVisible();
				await expect(menu.locator('.bu-popover-arrow')).toBeVisible();
				await expect(menu.getByRole('menuitem', { name: 'Download ZIP', exact: true })).toHaveCSS(
					'padding-right',
					'12px'
				);
				const bounds = (await menu.locator('.menu-surface').boundingBox())!;
				expect(bounds.x).toBeGreaterThanOrEqual(0);
				expect(bounds.y).toBeGreaterThanOrEqual(0);
				expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
				expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
				await page.keyboard.press('Escape');
			}
		}
		await page.evaluate((theme) => {
			if (theme) document.documentElement.dataset.theme = theme;
			else delete document.documentElement.dataset.theme;
		}, originalTheme);
		const touch = await page.context().newCDPSession(page);
		for (const target of [choice, trigger]) {
			const box = (await target.boundingBox())!;
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
			});
			await expect(menu).toBeVisible();
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await expect(menu).toBeVisible();
			await page.keyboard.press('Escape');
		}
		const pointer = {
			pointerId: 71,
			pointerType: 'touch',
			isPrimary: true,
			button: 0,
			clientX: 80,
			clientY: 90
		};
		await choice.dispatchEvent('pointerdown', pointer);
		await choice.dispatchEvent('pointermove', { ...pointer, clientY: 120 });
		await choice.dispatchEvent('pointerup', pointer);
		await page.waitForTimeout(600);
		await expect(menu).toBeHidden();
		await expect(choice).toHaveAttribute('aria-pressed', 'false');
		await trigger.click();
		const downloaded = page.waitForEvent('download');
		await menu.getByRole('menuitem', { name: 'Download ZIP', exact: true }).click();
		const download = await downloaded;
		expect(download.suggestedFilename()).toBe(`Adventurer copy - ${name}.pixeldoll.zip`);
		const { readCharacterZip } = await import('../../src/lib/store/import.ts');
		const imported = await readCharacterZip(new Uint8Array(readFileSync((await download.path())!)));
		if (kind === 'outfit') expect(imported.project.manifest.presets).toHaveLength(1);
		else
			expect(imported.project.manifest.rig.animations.map((move) => move.id)).toEqual([
				'default',
				'walk'
			]);
		// Moves and outfits both go to the Trash, asking first.
		await trigger.click();
		await menu.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
		const confirm = page.getByRole('alertdialog', {
			name: `Move ${name} to Trash?`,
			exact: true
		});
		await expect(confirm.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(row).toBeVisible();
		await trigger.click();
		await menu.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
		await confirm.getByRole('button', { name: 'Move to Trash', exact: true }).click();
		if (kind === 'outfit') {
			// Its notice brings it back from the Trash.
			await expect(row).toHaveCount(0);
			await page
				.locator('.bu-toast-region')
				.getByRole('button', { name: 'Undo', exact: true })
				.click();
			await expect(row).toBeVisible();
			// A dress edit made while it was in the Trash: undoing that edit later never takes the outfit away again.
			await trigger.click();
			await menu.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
			await confirm.getByRole('button', { name: 'Move to Trash', exact: true }).click();
			await expect(row).toHaveCount(0);
			// Its row left with the focus: the outfit now last in the list takes it.
			await expect(page.locator('.outfits .row[aria-pressed]').last()).toBeFocused();
			await equipmentGroup(page, 'Head');
			await section(page, 'Head')
				.getByRole('button', { name: /^Wizard hat(,|$)/ })
				.click();
			await equipmentMode(page, 'Outfits');
			await page
				.locator('.bu-toast-region')
				.getByRole('button', { name: 'Undo', exact: true })
				.first()
				.click();
			await expect(row).toBeVisible();
			await page.keyboard.press('Control+z');
			await expect(row).toBeVisible();
			await trigger.click();
			await menu.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
			await confirm.getByRole('button', { name: 'Move to Trash', exact: true }).click();
		}
		await expect(row).toHaveCount(0);
		// Like every Move to Trash, focus goes on to the row that took its place.
		if (kind === 'move') await expect(page.locator('.move-list .move-row:focus')).toHaveCount(1);
		await reloadStudio(page);
		await equipmentMode(page, kind === 'outfit' ? 'Outfits' : 'Moves');
		await expect(row).toHaveCount(0);
		if (kind === 'move') {
			const remaining = page.locator('.move-list .character-entry');
			while ((await remaining.count()) > 0) {
				await remaining
					.last()
					.getByRole('button', { name: /^More actions/ })
					.click();
				await page.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
				await page
					.getByRole('alertdialog')
					.getByRole('button', { name: 'Move to Trash', exact: true })
					.click();
				await expect(page.getByRole('alertdialog')).toHaveCount(0);
			}
			await equipmentMode(page, 'States');
			await expect(remaining).toHaveCount(1);
			await remaining
				.getByRole('button', { name: 'More actions for Standing', exact: true })
				.click();
			await expect(
				page.getByRole('menuitem', { name: 'Move to Trash…', exact: true })
			).toHaveAttribute('aria-disabled', 'true');
			await expect(remaining).toContainText('Standing');
		}
	});
}

test('a character moved to the Trash from the selection list hands focus to the row that took its place', async ({
	page
}) => {
	await editableCopy(page);
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	const rows = page.locator('.character-rows');
	const copy = rows.locator('.character-entry').filter({ hasText: /copy/ });
	await copy.getByRole('button', { name: /^More actions for / }).click();
	await page.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Move to Trash', exact: true })
		.click();
	await expect(copy).toHaveCount(0);
	// The copy was the last row, so the row before it, the last demo, takes focus.
	await expect(rows.locator('.character-row').nth(DEMO_COUNT - 1)).toBeFocused();
});

test('item long-press opens without wearing, cancels on movement, and downloads an editable item ZIP', async ({
	page
}) => {
	await editableCopy(page);
	await equipmentGroup(page, 'Head');
	const tile = section(page, 'Head').getByRole('button', { name: /^Wizard hat(,|$)/ });
	const worn = await tile.getAttribute('aria-pressed');
	await tile.click({ button: 'right' });
	await expect(itemMenu(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(itemMenu(page)).toBeHidden();
	const pointer = {
		pointerId: 71,
		pointerType: 'touch',
		isPrimary: true,
		button: 0,
		clientX: 80,
		clientY: 90
	};
	const touch = await page.context().newCDPSession(page);
	for (const target of [
		tile,
		section(page, 'Head').getByRole('button', { name: 'More options for Wizard hat', exact: true })
	]) {
		const box = (await target.boundingBox())!;
		await touch.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
		});
		await expect(itemMenu(page)).toBeVisible();
		await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect(itemMenu(page)).toBeVisible();
		await expect(tile).toHaveAttribute('aria-pressed', worn!);
		await page.keyboard.press('Escape');
		await expect(itemMenu(page)).toBeHidden();
	}
	await tile.dispatchEvent('pointerdown', pointer);
	await tile.dispatchEvent('pointermove', { ...pointer, clientY: 120 });
	await tile.dispatchEvent('pointerup', pointer);
	await expect(itemMenu(page)).toBeHidden();
	await tile.click();
	await expect(tile).not.toHaveAttribute('aria-pressed', worn!);
	await tile.click({ button: 'right' });
	const downloaded = page.waitForEvent('download');
	await itemMenu(page).getByRole('menuitem', { name: 'Download ZIP', exact: true }).click();
	const download = await downloaded;
	expect(download.suggestedFilename()).toBe('Adventurer copy - Wizard hat.pixeldoll.zip');
	const bytes = readFileSync((await download.path())!);
	const { readCharacterZip } = await import('../../src/lib/store/import.ts');
	const imported = await readCharacterZip(new Uint8Array(bytes));
	expect(
		imported.project.manifest.items.filter((item) => !item.variantOf).map((item) => item.name)
	).toContain('Wizard hat');
	expect(imported.project.manifest.items.filter((item) => !item.variantOf)).toHaveLength(2);
});
const menuOpen = (page: Page) => itemMenu(page).evaluate((m) => m.matches(':popover-open'));
/** The open menu is an arrowed popover fully inside the viewport. */
async function expectAnchoredMenu(page: Page) {
	const menu = itemMenu(page);
	await expect.poll(() => menuOpen(page)).toBe(true);
	await expect(menu.locator('.bu-popover-arrow')).toBeVisible();
	const viewport = page.viewportSize()!;
	const box = (await menu.locator('.bu-popover-surface').boundingBox())!;
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.y).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
	expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
}

test('item tiles open their own menu by ⋮, right-click and Shift+F10, and Escape returns to the ⋮', async ({
	page
}) => {
	// Shared equipment tests exercise the settings switch. Seed the choice needed after deleting the own tile.
	await page.addInitScript(() => localStorage.setItem('pixeldoll.wardrobe.showDemo', '1'));
	await editableCopy(page);
	await equipmentGroup(page, 'Head');
	// At the very top of the list, under Equipped, Head's first tiles sit wholly below its own header.
	await page
		.locator('#wardrobe-list')
		.evaluate((list) => list.scrollTo({ top: 0, behavior: 'instant' }));
	const head = section(page, 'Head');
	// The character's own tile: once it is deleted, the demo's own Wizard hat is offered from the demo instead, in the
	// same grid.
	const grid = head.getByRole('group', { name: 'Head items', exact: true });
	const hat = grid
		.getByRole('button', { name: /^Wizard hat(,|$)/ })
		.and(page.locator('.bu-tile:not(.shared-tile)'));
	const more = head.getByRole('button', { name: 'More options for Wizard hat', exact: true });
	await expect(more.locator('svg')).toHaveCount(1);
	// A sibling control, never nested in the tile, drawn 3 px inside its top-right corner at 28 by 25 px.
	expect(await more.evaluate((b) => !!b.closest('.item-tile'))).toBe(false);
	// Desktop keeps the ⋮ out of sight until the tile is hovered, without moving anything.
	await page.mouse.move(0, 0);
	await expect(more).toHaveCSS('opacity', '0');
	await hat.hover();
	await expect(more).toHaveCSS('opacity', '1');
	await page.mouse.move(0, 0);
	await expect(more).toHaveCSS('opacity', '0');
	await expect(more).toHaveAttribute('aria-haspopup', 'menu');
	await expect(more).toHaveAttribute('aria-expanded', 'false');
	const hit = (await more.boundingBox())!;
	const tile = (await hat.boundingBox())!;
	expect([
		tile.x + tile.width - (hit.x + hit.width),
		hit.y - tile.y,
		hit.width,
		hit.height
	]).toEqual([3, 3, 28, 25]);
	// Only the top and right gaps extend the target; the bottom and left follow the visible button.
	expect(
		await more.evaluate((button) => {
			const reach = getComputedStyle(button, '::before');
			return [reach.content, reach.position, reach.top, reach.right, reach.width, reach.height];
		})
	).toEqual(['""', 'absolute', '-3px', '-3px', '31px', '28px']);
	const targets = await more.evaluate((button) => {
		const r = button.getBoundingClientRect();
		return [
			[r.left + r.width / 2, r.top - 2],
			[r.right + 2, r.top + r.height / 2],
			[r.right + 2, r.top - 2],
			[r.left + 1, r.bottom - 1],
			[r.left - 1, r.top + r.height / 2],
			[r.left + r.width / 2, r.bottom + 1]
		].map(([x, y]) =>
			document.elementFromPoint(x!, y!)?.closest('button')?.classList.contains('tile-more')
		);
	});
	expect(targets).toEqual([true, true, true, true, false, false]);
	// The worn check and status sit in the opposite, top-left corner, 6 px inside the 1 px border.
	const status = (await hat.locator('.tile-status, .bu-tile-check').first().boundingBox())!;
	expect(status.x).toBeCloseTo(tile.x + 7, 0);
	expect(status.x + status.width).toBeLessThan(hit.x);
	// Category actions retain their contextual 44 px targets.
	const categoryMore = head.getByRole('button', { name: 'More actions for Head', exact: true });
	const categoryPlus = head.getByRole('button', { name: 'New head item', exact: true });
	const title = head.locator('[data-slot-button="head"]');
	const header = head.locator('.wardrobe-section-head');
	await expect(categoryMore).toHaveCSS('pointer-events', 'none');
	await expect(categoryPlus).toHaveCSS('pointer-events', 'none');
	await expect(title.locator('.bu-section-count > [aria-hidden]')).toHaveText('2');
	const restingWidth = (await title.boundingBox())!.width;
	expect(restingWidth).toBeCloseTo((await header.boundingBox())!.width, 0);
	await page.keyboard.press('Tab');
	await title.focus();
	await page.keyboard.press('Tab');
	await expect(categoryPlus).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(categoryMore).toBeFocused();
	await page.getByRole('tab', { name: 'Wardrobe', exact: true }).focus();
	await hat.hover();
	await expect(categoryMore).toHaveCSS('pointer-events', 'auto');
	expect((await title.boundingBox())!.width).toBeLessThan(restingWidth);
	for (const name of ['New head item', 'More actions for Head']) {
		const box = (await head.getByRole('button', { name, exact: true }).boundingBox())!;
		expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(44);
	}
	const plus = (await head
		.getByRole('button', { name: 'New head item', exact: true })
		.boundingBox())!;
	expect((await categoryMore.boundingBox())!.x - (plus.x + plus.width)).toBeCloseTo(2, 0);
	// Empty and New tiles have no menu.
	await expect(head.getByRole('button', { name: /^More options for Empty/ })).toHaveCount(0);

	await more.click();
	await expectAnchoredMenu(page);
	await expect(more).toHaveAttribute('aria-expanded', 'true');
	const items = itemMenu(page).getByRole('menuitem');
	await expect(items.first()).toHaveAccessibleName('View and edit…');
	// The tile's warning is flagged on Details, where it is dealt with: a dot, and the reason as its description.
	await expect(items.first()).toHaveAccessibleDescription(/^Missing frames in \d+ moves?$/);
	await expect(items.first().locator('.details-dot')).toBeVisible();
	await expect(items.first()).toBeFocused();
	await expect(items.last()).toHaveAccessibleName('Move to Trash…');
	const iconOffsets = await items.evaluateAll((rows) =>
		rows.map(
			(row) =>
				row.querySelector('svg')!.getBoundingClientRect().left - row.getBoundingClientRect().left
		)
	);
	expect(iconOffsets).toEqual(Array(iconOffsets.length).fill(iconOffsets.at(-1)));
	await expect(itemMenu(page).getByRole('menuitem', { name: /Wear|Take off/ })).toHaveCount(0);
	// Worn or not, the menu keeps the same rows and Recolor stays available.
	const rows = await items.evaluateAll((list) =>
		list.map((row) => row.getAttribute('aria-label') ?? row.textContent)
	);
	await page.keyboard.press('ArrowDown');
	await expect(items.nth(1)).toHaveAccessibleName('Open in image editor…');
	await expect(items.nth(1)).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(items.nth(2)).toHaveAccessibleName('Recolor');
	await expect(items.nth(2)).toBeEnabled();
	await expect(items.nth(2)).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(items.nth(3)).toHaveAccessibleName('Make copy with new look…');
	await expect(items.nth(3)).toBeFocused();
	await page.keyboard.press('Escape');
	await hat.click();
	await expect(hat).toHaveAttribute('aria-pressed', 'true');
	await more.click();
	await expect(items.nth(2)).not.toHaveAttribute('aria-disabled');
	expect(
		await items.evaluateAll((list) =>
			list.map((row) => row.getAttribute('aria-label') ?? row.textContent)
		)
	).toEqual(rows);
	await page.keyboard.press('Escape');
	await hat.click();
	await expect(hat).toHaveAttribute('aria-pressed', 'false');
	await more.focus();
	await expect.poll(() => menuOpen(page)).toBe(false);
	await expect(more).toBeFocused();
	await expect(more).toHaveAttribute('aria-expanded', 'false');
	// Focus returns to a visible trigger, never an invisible control.
	await expect(more).toHaveCSS('opacity', '1');

	// The same ⋮ toggles it closed again.
	await more.click();
	await expect.poll(() => menuOpen(page)).toBe(true);
	await expect(items.first()).toBeFocused();
	await more.click();
	await expect.poll(() => menuOpen(page)).toBe(false);
	await expect(more).toHaveAttribute('aria-expanded', 'false');
	// Tab and Shift+Tab out of the menu close it, like any menu; focus moves on rather than to the page.
	await more.click();
	await expect(items.first()).toBeFocused();
	await items.last().focus();
	await page.keyboard.press('Tab');
	await expect.poll(() => menuOpen(page)).toBe(false);
	expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
	await more.click();
	await expect(items.first()).toBeFocused();
	// The menu has no Wear toggle (a tap on the tile wears it): Shift+Tab from the first command leaves the menu.
	await expect(itemMenu(page).getByRole('button', { name: /^Wear / })).toHaveCount(0);
	await page.keyboard.press('Shift+Tab');
	await expect.poll(() => menuOpen(page)).toBe(false);

	// A press on a tile while the menu is open only dismisses the menu: it never also wears or takes off that tile.
	const helmet = head.getByRole('button', { name: /^Steel helmet(,|$)/ });
	const helmetWorn = (await helmet.getAttribute('aria-pressed'))!;
	// Head at the top of the list first: its tiles sit wholly below its header, and the hat's menu has room to open
	// below the hat instead of beside it, over the helmet's press (Equipped above Head leaves it too little room, and
	// the full item menu needs a tall window).
	await page.setViewportSize({ width: 1440, height: 1080 });
	await equipmentGroup(page, 'Head');
	await page.mouse.move(0, 0);
	await more.click();
	await expect.poll(() => menuOpen(page)).toBe(true);
	await expect(items.first()).toBeFocused();
	await helmet.click({ position: { x: 8, y: 8 } });
	await expect.poll(() => menuOpen(page)).toBe(false);
	await expect(helmet).toHaveAttribute('aria-pressed', helmetWorn);
	// The next press acts as usual (pressed twice, so the outfit is unchanged).
	await helmet.click();
	await expect(helmet).not.toHaveAttribute('aria-pressed', helmetWorn);
	await helmet.click();
	await expect(helmet).toHaveAttribute('aria-pressed', helmetWorn);

	// The hat lacks north Walk and Cross punch frames (and more in this copy): a warning on its tile, in its name
	// and in its menu.
	await expect(hat).toHaveAccessibleName(/^Wizard hat, missing frames in \d+ moves$/);
	await expect(hat.locator('.tile-status[data-tone="warning"]')).toBeVisible();
	await hat.click({ button: 'right' });
	await expectAnchoredMenu(page);
	await expect(itemMenu(page)).toContainText('Wizard hat');
	await expect(itemMenu(page).locator('.item-menu-marks')).toContainText(
		/Missing frames in \d+ moves; it hides there\./
	);
	await page.keyboard.press('Escape');
	await expect(more).toBeFocused();

	await hat.focus();
	await page.keyboard.press('Shift+F10');
	await expectAnchoredMenu(page);
	await expect(items.first()).toBeFocused();

	// Delete asks first, focusing the safe choice.
	await items.last().click();
	const deleteAlert = page.getByRole('alertdialog', { name: 'Move Wizard hat to Trash?' });
	await expect(itemMenu(page)).not.toBeVisible();
	await expect(deleteAlert.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
	// Focus lands on an item or Empty. Creation controls are outside the equipment sequence.
	const neighbor = await hat.evaluate((tile) => {
		const tiles = [
			...tile.closest('.slot-tiles')!.querySelectorAll<HTMLElement>('[data-row], [data-tile]')
		];
		const at = tiles.indexOf(tile as HTMLElement);
		return (tiles[at + 1] ?? tiles[at - 1]).getAttribute('aria-label')!;
	});
	expect(neighbor).toBeTruthy();
	await deleteAlert.getByRole('button', { name: 'Move to Trash', exact: true }).click();
	await expect(hat).toHaveCount(0);
	await expect(grid.locator('.shared-tile', { hasText: 'Wizard hat' })).toHaveAccessibleName(
		/^Wizard hat, free from Adventurer(,|$)/
	);
	await expect(head.getByRole('button', { name: neighbor, exact: true })).toBeFocused();

	// Details opens the item sheet; closing it returns focus to this tile's ⋮.
	const helmetMore = head.getByRole('button', {
		name: 'More options for Steel helmet',
		exact: true
	});
	await helmetMore.click();
	await itemMenu(page).getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const details = page.locator('dialog.item-detail[open]');
	await expect(details.locator('.sheet-title')).toHaveText('Steel helmet');
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(helmetMore).toBeFocused();

	// Scrolling the ⋮ out of view closes the menu; focus stays on that ⋮, without scrolling back or jumping to the header.
	await helmetMore.click();
	await expect.poll(() => menuOpen(page)).toBe(true);
	await expect(items.first()).toBeFocused();
	await page.locator('#wardrobe-list').evaluate((list) => (list.scrollTop += 2000));
	await expect.poll(() => menuOpen(page)).toBe(false);
	await expect(helmetMore).toBeFocused();
	await expect(helmetMore).not.toBeInViewport();

	// Phones get the same arrowed popover, kept on screen.
	await page.setViewportSize({ width: 390, height: 844 });
	await equipmentGroup(page, 'Head');
	await helmetMore.click();
	await expectAnchoredMenu(page);
	await page.keyboard.press('Escape');
	await expect(helmetMore).toBeFocused();
});

test('an item stored without colors keeps the colors derived at open through a recolor', async ({
	page
}) => {
	await editableCopy(page);
	// Items made by PixelLab are stored without palettes; the Studio derives them each time it opens the character.
	const stored = () =>
		page.evaluate(
			() =>
				new Promise<{ id: string; materials: string[]; variants: Record<string, string> }>(
					(resolve, reject) => {
						const r = indexedDB.open('pixeldoll');
						r.onerror = () => reject(r.error);
						r.onsuccess = () => {
							const db = r.result,
								q = db.transaction('projects').objectStore('projects').getAll();
							q.onsuccess = () => {
								db.close();
								const rec = q.result.find((p) => p.manifest?.name === 'Adventurer copy'),
									cape = rec.manifest.items.find((it: { name: string }) => it.name === 'Red cape');
								resolve({
									id: cape.id,
									materials: rec.manifest.materials
										.filter((m: { owner: string }) => m.owner === cape.id)
										.map((m: { id: string }) => m.id),
									variants: rec.dress?.current?.variants ?? {}
								});
							};
						};
					}
				)
		);
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const r = indexedDB.open('pixeldoll');
				r.onerror = () => reject(r.error);
				r.onsuccess = () => {
					const db = r.result,
						t = db.transaction('projects', 'readwrite'),
						s = t.objectStore('projects'),
						q = s.openCursor();
					q.onsuccess = () => {
						const cursor = q.result;
						if (!cursor) return;
						const rec = cursor.value;
						if (rec.manifest?.name !== 'Adventurer copy') return cursor.continue();
						const cape = rec.manifest.items.find((it: { name: string }) => it.name === 'Red cape');
						cape.materials = [];
						rec.manifest.materials = rec.manifest.materials.filter(
							(m: { owner: string }) => m.owner !== cape.id
						);
						cursor.update(rec);
					};
					t.onabort = t.onerror = () => reject(t.error);
					t.oncomplete = () => {
						db.close();
						resolve();
					};
				};
			})
	);
	const { id } = await stored();
	expect((await stored()).materials).toEqual([]);
	await reloadStudio(page);
	await equipmentMode(page, 'Colors');
	const cape = page.locator(`.color-sections [data-owner="${id}"]`);
	await cape.locator('.color-tile').first().click();
	await page.locator('#color-picker').getByRole('radio', { name: 'moss', exact: true }).click();
	// The first save after opening stores the derived palette instead of dropping it, so the open picker stays usable.
	await expect.poll(async () => (await stored()).materials).not.toEqual([]);
	const saved = await stored();
	expect(saved.variants[saved.materials[0]]).toBe('moss');
	await expect(cape.locator('.color-tile')).toHaveCount(saved.materials.length);
	await expect(
		page.locator('#color-picker').getByRole('radio', { name: 'moss', exact: true })
	).toHaveAttribute('aria-checked', 'true');
	await expect(page.locator('.toast', { hasText: 'Something went wrong' })).toHaveCount(0);
});

test('tile status shows on the tile and in its name, and Recolor opens the item’s colors', async ({
	page
}) => {
	await editableCopy(page);
	// The worn helmet hides the worn hair.
	await pickItem(page, 'Steel helmet');
	let details = await selectedItemDetails(page);
	await openItemSection(details, 'Outfit');
	const hairChip = details
		.getByRole('group', { name: 'Hide other items while worn', exact: true })
		.getByRole('switch', { name: 'Hair', exact: true });
	await expect(hairChip).not.toBeChecked();
	// Hair is trimmed under the helmet by default; showing all of it is an explicit, undoable choice.
	const wholeHair = details.getByRole('switch', { name: 'Show all of Hair under it', exact: true });
	await expect(wholeHair).not.toBeChecked();
	await expect(details).toContainText('This item may partly cover Hair.');
	await wholeHair.click();
	await expect(wholeHair).toBeChecked();
	await expect(details).not.toContainText('This item may partly cover Hair.');
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'Undo Show all of Hair under it', exact: true }).click();
	details = await selectedItemDetails(page);
	await openItemSection(details, 'Outfit');
	await expect(wholeHair).not.toBeChecked();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'Redo Show all of Hair under it', exact: true }).click();
	await reloadStudio(page);
	await pickItem(page, 'Steel helmet');
	details = await selectedItemDetails(page);
	await openItemSection(details, 'Outfit');
	await expect(wholeHair).toBeChecked();
	await wholeHair.click();
	await expect(wholeHair).not.toBeChecked();
	await hairChip.click();
	// The chip itself shows the saved hide (the manifest is raw state, refreshed through doc.rev).
	await expect(hairChip).toBeChecked();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await equipmentGroup(page, 'Hair');
	const hair = section(page, 'Hair').getByRole('button', {
		name: 'Messy brown hair, hidden by another item',
		exact: true
	});
	await expect(hair).toHaveAttribute('data-dim');
	// A worn tile shows its check mark, and beside it the hidden status, also in its name and dimmed art.
	await expect(hair.locator('.bu-tile-check')).toBeVisible();
	await expect(hair.locator('.tile-status[data-tone="hidden"]')).toHaveAttribute(
		'title',
		'Hidden by another item.'
	);
	await section(page, 'Hair')
		.getByRole('button', { name: 'More options for Messy brown hair', exact: true })
		.click();
	await expect(itemMenu(page)).toContainText('Hidden by another item');
	await page.keyboard.press('Escape');
	// No Demo badge on tiles.
	await expect(page.locator('.equipment-scroll .item-tile .badge')).toHaveCount(0);

	await pickItem(page, 'Red cape');
	details = await selectedItemDetails(page);
	// The trimmed sheet links to the Colors tab instead of repeating it.
	await expect(details.locator('.colors')).toHaveCount(0);
	await details.getByRole('button', { name: 'Item actions', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Recolor', exact: true }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(
		page
			.getByRole('tablist', { name: 'Customization panels', exact: true })
			.getByRole('tab', { name: 'Colors', exact: true })
	).toHaveAttribute('aria-selected', 'true');
	const heading = page.locator('.color-sections').getByRole('heading', { name: 'Red cape' });
	await expect(heading).toBeInViewport();
	const list = (await page.locator('.color-sections').boundingBox())!;
	expect(Math.abs((await heading.boundingBox())!.y - list.y)).toBeLessThan(24);

	await equipmentGroup(page, 'Head');
	const hat = section(page, 'Head').getByRole('button', { name: /^Wizard hat\b/ });
	await expect(hat).toHaveAttribute('aria-pressed', 'false');
	await expect(
		section(page, 'Head').getByRole('button', { name: /^Steel helmet\b/ })
	).toHaveAttribute('aria-pressed', 'true');
	await hat.click({ button: 'right' });
	await itemMenu(page).getByRole('menuitem', { name: 'Recolor', exact: true }).click();
	const unworn = section(page, 'Wizard hat');
	await expect(unworn.getByRole('heading', { name: 'Wizard hat' })).toBeFocused();
	await expect(unworn.getByText('Not worn', { exact: true })).toBeVisible();
	const rail = page.locator('.color-panes nav');
	const hatOnRail = rail.getByRole('button', { name: 'Wizard hat', exact: true });
	await expect(hatOnRail).toHaveAccessibleDescription('Not worn');
	await expect(hatOnRail).toHaveAttribute('aria-current', 'true');
	await rail.getByRole('button', { name: 'Character', exact: true }).click();
	await hatOnRail.click();
	await expect(unworn.getByRole('heading', { name: 'Wizard hat' })).toBeInViewport();
	const canvas = unworn.locator('canvas');
	const pixels = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
	const before = await pixels();
	// Its first palette tile opens the shared color picker; Undo, outside it, closes it.
	const hatTile = unworn.locator('.color-tile').first();
	const colorPicker = page.locator('#color-picker');
	const swatch = colorPicker.getByRole('radio', { name: 'azure', exact: true });
	const picker = colorPicker.locator('input[type="color"]');
	await hatTile.click();
	await picker.evaluate((input: HTMLInputElement) => {
		input.value = '#00ff00';
		input.dispatchEvent(new Event('input', { bubbles: true }));
	});
	await expect.poll(pixels).not.toBe(before);
	await picker.evaluate((input) => input.dispatchEvent(new Event('blur')));
	await expect.poll(pixels).toBe(before);
	await swatch.click();
	await expect.poll(pixels).not.toBe(before);
	await expect(swatch).toBeChecked();
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect.poll(pixels).toBe(before);
	await hatTile.click();
	await swatch.click();
	await page.keyboard.press('Escape');

	await equipmentGroup(page, 'Head');
	await expect(hat).toHaveAttribute('aria-pressed', 'false');
	await expect(
		section(page, 'Head').getByRole('button', { name: /^Steel helmet\b/ })
	).toHaveAttribute('aria-pressed', 'true');
	await equipmentMode(page, 'Colors');
	await expect(unworn).toHaveCount(0);
	await equipmentGroup(page, 'Head');
	await hat.click();
	await expect(hat).toHaveAttribute('aria-pressed', 'true');
	await hat.click({ button: 'right' });
	await itemMenu(page).getByRole('menuitem', { name: 'Recolor', exact: true }).click();
	await hatTile.click();
	await expect(swatch).toBeChecked();
	await expect(unworn.getByText('Not worn', { exact: true })).toHaveCount(0);
});

/** Page-data tests load the dev server, whose /src modules the preview server does not serve. */
const devBaseURL = (info: TestInfo) =>
	info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!;

const wornItem = (page: Page, slot: string) =>
	page.evaluate(
		async ({ path, slot }) => {
			const state = await import(path);
			return state.doc.items[slot] ?? null;
		},
		{ path: '/src/studio/state.svelte.ts', slot }
	);

const headLayerOverrides = (page: Page) =>
	page.evaluate(async (path) => {
		const state = await import(path);
		return (
			state.store.project?.manifest.slots.find((slot: { id: string }) => slot.id === 'head')
				?.zOverrides ?? []
		);
	}, '/src/studio/state.svelte.ts');

const headDepths = (page: Page) =>
	page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		const composePath = '/src/lib/compose/compose.ts';
		const { store, ui } = await import(statePath);
		const { drawList } = await import(composePath);
		const manifest = store.project.manifest;
		return ['south', 'east'].map(
			(dir) =>
				drawList(
					manifest,
					{ head: 'hat_wizard', hair: 'hair_brown', back: 'cape_red' },
					ui.anim,
					dir,
					0
				).find((draw: { item: { id: string } }) => draw.item.id === 'hat_wizard').z
		);
	});

/** The worn helmet hides the worn hair through its Hide other items while worn switch. */
async function hideHairWithHelmet(page: Page) {
	await pickItem(page, 'Steel helmet');
	const details = await selectedItemDetails(page);
	await openItemSection(details, 'Outfit');
	await details
		.getByRole('group', { name: 'Hide other items while worn', exact: true })
		.getByRole('switch', { name: 'Hair', exact: true })
		.check();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
}

test('item details wears and takes off from its primary action', async ({ page }, info) => {
	await editableCopy(page, devBaseURL(info));
	const details = await openItemDetails(page, 'Wizard hat');
	const wear = details.getByRole('button', { name: 'Wear', exact: true });
	// The wear action is visible before opening any sections.
	await expect(wear).toBeInViewport();
	await wear.click();
	await expect.poll(() => wornItem(page, 'head')).toBe('hat_wizard');
	await expect(details.getByRole('button', { name: 'Take off', exact: true })).toBeVisible();
	await details.getByRole('button', { name: 'Take off', exact: true }).click();
	await expect.poll(() => wornItem(page, 'head')).toBe(null);
	await expect(details.getByRole('button', { name: 'Wear', exact: true })).toBeVisible();
});

test('the image editor speaks the language of PixelDoll and follows a change of it', async ({
	page
}, info) => {
	await editableCopy(page, devBaseURL(info));
	await pickItem(page, 'Red cape');
	const cape = await selectedItemDetails(page);
	await cape
		.getByRole('button', { name: 'More options for Red cape facing South', exact: true })
		.click();
	await cape.getByRole('menuitem', { name: 'Open in image editor…', exact: true }).click();
	await expect(page.getByRole('dialog', { name: /^Image editor/ })).toBeVisible();
	// By tag: the name of the dialog around it changes with the language.
	const editor = page.locator('pixiful-editor');
	const words = editor.locator('.app');
	await expect(words).toHaveAttribute('lang', 'en');
	await expect(editor.getByRole('button', { name: 'Close Pixiful', exact: true })).toBeVisible();
	const layers = () =>
		editor.evaluate(async (node) =>
			(await (node as import('pixiful').PixelEditorElement).getController())
				.getState()
				.layers.map(({ name }) => name)
		);
	const before = await layers();
	const select = (id: string) =>
		page.evaluate(async (locale) => {
			const path = '/src/lib/i18n.ts';
			return (await import(path)).selectLanguage(locale);
		}, id);
	// A change of language while the editor is open: both follow, and the editor stays open on the drawing.
	expect(await select('ja')).toBe(true);
	await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
	await expect(words).toHaveAttribute('lang', 'ja');
	await expect(editor.getByRole('button', { name: 'Pixifulを閉じる', exact: true })).toBeVisible();
	// PixelDoll names its layers in its own language; the drawing has the layers it had.
	expect(await layers()).toHaveLength(before.length);
	expect(await select('pt-BR')).toBe(true);
	await expect(words).toHaveAttribute('lang', 'pt-BR');
	// The editor keeps nothing of its own: the choice lives in PixelDoll's storage alone.
	expect(
		await page.evaluate(() => Object.keys(localStorage).filter((key) => /pixiful/i.test(key)))
	).toEqual([]);
	// An editor opened later starts in the language of the moment.
	await editor.getByRole('button', { name: 'Fechar o Pixiful', exact: true }).click();
	await expect(editor).toHaveCount(0);
});

test('item details names what hides an item and shows it again', async ({ page }, info) => {
	await editableCopy(page, devBaseURL(info));
	await hideHairWithHelmet(page);
	await pickItem(page, 'Red cape');
	const cape = await selectedItemDetails(page);
	await cape
		.getByRole('button', { name: 'More options for Red cape facing South', exact: true })
		.click();
	await cape.getByRole('menuitem', { name: 'Open in image editor…', exact: true }).click();
	const editor = page.getByRole('dialog', { name: /^Image editor/ }).locator('pixiful-editor');
	await expect
		.poll(() =>
			editor.evaluate(async (node) => {
				const { layers } = (
					await (node as import('pixiful').PixelEditorElement).getController()
				).getState();
				const hair = layers.filter(({ name }) => name.startsWith('Messy brown hair'));
				return [hair.length > 0, hair.some(({ visible }) => visible)];
			})
		)
		.toEqual([true, false]);
	await editor.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await openItemSection(cape, 'Outfit');
	await cape.getByRole('switch', { name: 'Hair', exact: true }).check();
	await cape.getByRole('button', { name: 'Close', exact: true }).click();
	const details = await openItemDetails(page, 'Messy brown hair');
	const hidden = details.getByText(
		/^Hidden by (Red cape and Steel helmet|Steel helmet and Red cape)$/
	);
	await expect(hidden).toBeVisible();
	await openItemSection(details, 'Outfit');
	await expect(details.getByRole('button', { name: 'Bring forward', exact: true })).toBeDisabled();
	await expect(details.getByRole('button', { name: 'Send backward', exact: true })).toBeDisabled();
	await expect(details.getByText('Show this item to change its layer order.')).toBeVisible();
	await details.getByRole('button', { name: /^Stop .+ from hiding it$/ }).click();
	await expect(hidden).toHaveCount(0);
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await equipmentGroup(page, 'Hair');
	await expect(
		section(page, 'Hair')
			.getByRole('button', { name: /^Messy brown hair/ })
			.first()
	).not.toHaveAttribute('data-dim');
});

test('item details reorders layers for an unworn item, gates the ends and resets them', async ({
	page
}, info) => {
	await editableCopy(page, devBaseURL(info));
	const details = await openItemDetails(page, 'Wizard hat');
	const layerSection = await openItemSection(details, 'Outfit');
	const outfitButton = details.locator('[data-trail="itemPane.openOutfit"]');
	await outfitButton.click();
	const outfitMenu = details.getByRole('menu', { name: /^Open .+ in the outfit full size$/ });
	await expect(outfitMenu.getByRole('menuitem')).toHaveText(['Enlarge', 'Open in image editor…']);
	await outfitMenu.getByRole('menuitem', { name: 'Open in image editor…', exact: true }).click();
	const editor = page.getByRole('dialog', { name: /^Image editor/ }).locator('pixiful-editor');
	const expectHatAndOutfit = () =>
		expect
			.poll(() =>
				editor.evaluate(async (node) => {
					const { layers, target } = (
						await (node as import('pixiful').PixelEditorElement).getController()
					).getState();
					return {
						selected: layers.find(({ id }) => id === target.layerId)?.name,
						hatVisible: layers.some(({ name, visible }) => name === 'Wizard hat' && visible),
						vestVisible: layers.some(({ name, visible }) => name === 'Leather vest' && visible),
						helmetVisible: layers.some(({ name, visible }) => name === 'Steel helmet' && visible)
					};
				})
			)
			.toEqual({
				selected: 'Wizard hat',
				hatVisible: true,
				vestVisible: true,
				helmetVisible: false
			});
	await expectHatAndOutfit();
	await editor.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(outfitButton).toBeFocused();
	const hat = details.getByRole('button', {
		name: 'More options for Wizard hat facing South',
		exact: true
	});
	await hat.click();
	await details.getByRole('menuitem', { name: 'Open in image editor…', exact: true }).click();
	await expectHatAndOutfit();
	await editor.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(hat).toBeFocused();
	// The hat covers Walk only facing south and east: saved art there stays editable, a missing view only opens.
	await details.getByRole('combobox', { name: 'Move', exact: true }).selectOption('walk');
	await expect(hat).toHaveAttribute('aria-haspopup', 'menu');
	await expect(
		details.getByRole('button', { name: 'Open North (missing)', exact: true })
	).toHaveAttribute('aria-haspopup', 'dialog');
	await details.getByRole('combobox', { name: 'Move', exact: true }).selectOption('default');
	const forward = details.getByRole('button', { name: 'Bring forward', exact: true });
	const backward = details.getByRole('button', { name: 'Send backward', exact: true });
	// The hat is not worn; it is placed as if worn, so Backward works among the worn layers.
	await expect(backward).toBeEnabled();
	const before = await headLayerOverrides(page);
	const [south, east] = await headDepths(page);
	const direction = details.getByRole('switch', { name: 'Only for facing south' });
	await direction.check();
	await backward.click();
	const [southOnly, eastOnly] = await headDepths(page);
	expect(southOnly).toBeLessThan(south);
	expect(eastOnly).toBe(east);
	await direction.uncheck();
	// A step passes only what the shown facing visibly changes: facing south the hat is already behind everything it
	// overlaps, so the Outfit preview turns east, where it still has a layer to pass, and steps for every facing from there.
	await expect(backward).toBeDisabled();
	const outfitArt = details.locator('.layer-art canvas');
	const southBox = (await outfitArt.boundingBox())!;
	// Hidden copies of every facing label reserve the widest width; only the shown one is visible.
	const facingEast = details.getByText(/^Facing east$/i).filter({ visible: true });
	for (let turn = 0; turn < 8 && !(await facingEast.isVisible()); turn++)
		await details.getByRole('button', { name: 'Turn right', exact: true }).click();
	await expect(facingEast).toBeVisible();
	// Framed once for every facing, the outfit preview keeps its size as it turns, and opens full size in the viewer.
	const eastBox = (await outfitArt.boundingBox())!;
	expect([eastBox.width, eastBox.height]).toEqual([southBox.width, southBox.height]);
	await outfitButton.click();
	await expect(outfitMenu.getByRole('menuitem', { name: 'Enlarge', exact: true })).toBeVisible();
	await outfitMenu.getByRole('menuitem', { name: 'Enlarge', exact: true }).click();
	const outfitViewer = page.locator('dialog.image-viewer');
	await expect(outfitViewer.getByRole('combobox', { name: 'Direction', exact: true })).toHaveValue(
		'east'
	);
	await page.keyboard.press('Escape');
	await expect(outfitViewer).toHaveCount(0);
	await backward.click();
	await expect.poll(async () => (await headDepths(page))[1]).toBeLessThan(east);
	await expect.poll(() => headLayerOverrides(page)).not.toEqual(before);
	await expect(details.getByRole('button', { name: 'Reset order', exact: true })).toBeVisible();
	await expect(forward).toBeEnabled();
	// At the very back there is nothing left to move behind: the arrow disables instead of silently doing nothing.
	for (let step = 0; step < 8 && (await backward.isEnabled()); step++) await backward.click();
	await expect(backward).toBeDisabled();
	await expect(forward).toBeEnabled();
	// A disclosure toggles from the keyboard, and its controls stay reachable.
	const summary = details.locator('summary').filter({ hasText: 'Outfit' });
	await summary.focus();
	await page.keyboard.press('Enter');
	await expect(layerSection).not.toHaveAttribute('open', '');
	await page.keyboard.press('Space');
	await expect(layerSection).toHaveAttribute('open', '');
	await details.getByRole('button', { name: 'Reset order', exact: true }).click();
	await expect.poll(() => headLayerOverrides(page)).toEqual(before);
});

test('an unworn item in a hidden category is not called hidden and keeps its order controls', async ({
	page
}, info) => {
	await editableCopy(page, devBaseURL(info));
	await hideHairWithHelmet(page);
	// The helmet still hides Hair, but no hair item is worn now.
	await section(page, 'Hair').getByRole('button', { name: 'Empty hair', exact: true }).click();
	await expect.poll(() => wornItem(page, 'hair')).toBe(null);
	const details = await openItemDetails(page, 'Messy brown hair');
	await expect(details.getByText(/^Hidden by /)).toHaveCount(0);
	await openItemSection(details, 'Outfit');
	// Tucked under the helmet, the hair has nothing visible to cross in front of it, but it can still go further back.
	await expect(details.getByRole('button', { name: 'Send backward', exact: true })).toBeEnabled();
	await expect(details.getByText('Show this item to change its layer order.')).toHaveCount(0);
});

test('item details fill a phone screen and keep Wear pinned while the body scrolls', async ({
	page
}, info) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await editableCopy(page, devBaseURL(info));
	const details = await openItemDetails(page, 'Wizard hat');
	const viewport = page.viewportSize()!;
	const bounds = (await details.boundingBox())!;
	expect(Math.round(bounds.y)).toBe(0);
	expect(Math.round(bounds.height)).toBe(viewport.height);
	const wear = details.getByRole('button', { name: 'Wear', exact: true });
	await expect(wear).toBeInViewport();
	await expect(details.locator('summary').filter({ hasText: 'Moves & states' })).toContainText(
		/\d+ incomplete/
	);
	for (const section of ['Moves & states', 'Quality', 'Outfit', 'About', 'Technical details'])
		await openItemSection(details, section);
	await expect(details.getByRole('heading', { name: 'Quality', level: 3 })).toBeVisible();
	await details.locator('.sheet-body').evaluate((body) => (body.scrollTop = body.scrollHeight));
	await expect(wear).toBeInViewport();
	await expect(details.getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
});

test('ordinary character loading starts Wardrobe at the top (1280px)', async ({ page }, info) => {
	const width = 1280;
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.setViewportSize({ width, height: 844 });
	const url = info.config.projects.find((project) => project.name === 'browser-selftests')!.use
		.baseURL!;
	await page.goto(url);
	await expect(page.locator('.customize-action')).toBeEnabled({ timeout: 20_000 });
	await page.locator('.customize-action').click();
	const list = page.locator('#wardrobe-list');
	const atTop = async () => {
		await expect(list).toBeVisible();
		await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(0);
		// Equipped sits above the first slot, so the top of the list is Equipped.
		await expect(page.locator('[data-rail-equipped]')).toHaveAttribute('aria-current', 'true');
	};
	await atTop();
	await equipmentGroup(page, 'Back');
	await list.evaluate((element) => (element.scrollTop += 25));
	const offset = await list.evaluate((element) => element.scrollTop);
	expect(offset).toBeGreaterThan(0);
	await equipmentMode(page, 'Colors');
	await equipmentMode(page, 'Wardrobe');
	await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(offset);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openProject(state.doc.id, { quiet: true });
	});
	await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(offset);
	const copy = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.copyDemo();
		return state.doc.id;
	});
	await atTop();
	await list.evaluate((element) => (element.scrollTop = 25));
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openProject('fixture:s2');
	});
	await atTop();
	await equipmentGroup(page, 'Back');
	await equipmentMode(page, 'Colors');
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openProject(id);
	}, copy);
	await equipmentMode(page, 'Wardrobe');
	await atTop();
	await list.evaluate((element) => (element.scrollTop = 25));
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openProject(state.doc.id);
	});
	await atTop();
	await list.evaluate((element) => (element.scrollTop = 25));
	await equipmentMode(page, 'Colors');
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openProject(state.doc.id);
	});
	await equipmentMode(page, 'Wardrobe');
	await atTop();
	await page.reload();
	await atTop();
});

test('explicit item opens reveal shared IDs and quiet refresh keeps the selected tile in place', async ({
	page
}, info) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	const ids = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			state = await import(statePath);
		const projectPath = '/src/lib/store/project.ts',
			project = await import(projectPath);
		const dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		const first = await state.copyDemo();
		const context = await project.loadProject(first);
		const helmet = context.rec.manifest.items.find(
			(item: { id: string }) => item.id === 'helmet_steel'
		);
		context.rec.manifest.items.unshift(
			...Array.from({ length: 24 }, (_, index) => ({
				...structuredClone(helmet),
				id: `extra-helmet-${index}`,
				name: `Extra helmet ${index}`
			}))
		);
		await db.put('projects', first, context.rec);
		await state.openProject(first);
		const second = await state.copyDemo();
		await state.openProject(first, { wear: 'hat_wizard' });
		return { first, second };
	});
	const list = page.locator('#wardrobe-list');
	const visibleBelowHeader = async () => {
		await expect
			.poll(() =>
				list.evaluate((element) => {
					const tile = element.querySelector('[data-tile="hat_wizard"]')!.getBoundingClientRect();
					const header = element
						.querySelector('[data-group="head"] .bu-section-head')!
						.getBoundingClientRect();
					return tile.top >= header.bottom && tile.bottom <= element.getBoundingClientRect().bottom;
				})
			)
			.toBe(true);
	};
	await visibleBelowHeader();
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openProject(id, { wear: 'hat_wizard' });
	}, ids.second);
	await visibleBelowHeader();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openProject(state.doc.id, { wear: 'hat_wizard' });
	});
	await visibleBelowHeader();
	const before = await page.evaluate(() => ({
		selected: window.__studio!.ui.selected,
		scroll: document.querySelector('#wardrobe-list')!.scrollTop
	}));
	expect(before.selected).toBe('hat_wizard');
	expect(before.scroll).toBeGreaterThan(0);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openProject(state.doc.id, { quiet: true });
	});
	expect(await page.evaluate(() => window.__studio!.ui.selected)).toBe(before.selected);
	await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(before.scroll);
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path);
		await state.openProject(id);
	}, ids.first);
	await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(0);
	await page.evaluate(() => {
		window.__studio!.ui.selected = 'hat_wizard';
	});
	await visibleBelowHeader();
});

test('Wardrobe lands on a category picked while closed and reveals tiles below the sticky header', async ({
	page
}, info) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.setViewportSize({ width: 1280, height: 720 });
	// The dev server exposes the studio state (window.__studio) used to pick a category from elsewhere.
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const list = page.locator('#wardrobe-list');
	const rail = page.getByRole('navigation', { name: 'Equipment slots', exact: true });
	const railButtons = rail.locator('[data-rail]');
	const keys = await railButtons.evaluateAll((buttons) =>
		buttons.map((button) => button.getAttribute('data-rail'))
	);
	const atTop = (key: string | null, sticky = false) =>
		list.evaluate(
			(element, { key, sticky }) => {
				const group = element.querySelector<HTMLElement>(`[data-group="${key}"]`)!;
				const bar = group.querySelector('.bu-section-head')!;
				const view = element.getBoundingClientRect();
				const top = bar.getBoundingClientRect().top;
				return (
					Math.abs(top - view.top) <= 1 &&
					(!sticky || group.getBoundingClientRect().top < top - 8) &&
					Array.from(bar.querySelectorAll('button')).every((button) => {
						const bounds = button.getBoundingClientRect();
						return (
							bounds.top >= view.top + 5 &&
							bounds.left >= view.left &&
							bounds.right <= view.left + element.clientWidth + 1
						);
					})
				);
			},
			{ key, sticky }
		);
	// Equipped sits above the first slot: its rail entry brings the list back to the top.
	const equippedRail = rail.locator('[data-rail-equipped]');
	await equippedRail.click();
	await expect(list).toHaveJSProperty('scrollTop', 0);
	await expect(equippedRail).toHaveAttribute('aria-current', 'true');
	for (const [index, key] of keys.entries()) {
		const shortcut = railButtons.nth(index);
		await shortcut.click();
		await expect(shortcut).toHaveAttribute('aria-current', 'true');
		expect(await atTop(key), `${key} after rail navigation`).toBe(true);
		await list.evaluate((element) => (element.scrollTop += 16));
		expect(await atTop(key, true), `${key} while scrolling`).toBe(true);
	}
	await equippedRail.click();
	await expect(list).toHaveJSProperty('scrollTop', 0);
	await equipmentGroup(page, 'Back');
	await equipmentMode(page, 'Colors');
	// Another view (a review, a missing-frames link) picks a category while the Wardrobe is closed.
	await page.evaluate(() => {
		const s = (window as unknown as { __studio: { ui: { group: string; tab: string } } }).__studio;
		s.ui.group = 'main_hand';
		s.ui.tab = 'wardrobe';
	});
	const top = async (name: string) =>
		(await section(page, name).boundingBox())!.y - (await list.boundingBox())!.y;
	await expect.poll(() => top('Main hand')).toBeLessThan(4);
	await expect(rail.getByRole('button', { name: /^Main hand\b/ })).toHaveAttribute(
		'aria-current',
		'true'
	);

	// A tile half under a category's sticky header is brought fully into view when selected.
	await equipmentGroup(page, 'Head');
	const head = section(page, 'Head');
	const header = head.locator('.bu-section-head');
	const hat = head.getByRole('button', { name: /^Wizard hat(,|$)/ });
	await list.evaluate((el) => (el.scrollTop += 50));
	await page.evaluate(() => {
		(window as unknown as { __studio: { ui: { selected: string } } }).__studio.ui.selected =
			'hat_wizard';
	});
	await expect
		.poll(async () => {
			const tile = (await hat.boundingBox())!,
				bar = (await header.boundingBox())!,
				box = (await list.boundingBox())!;
			return tile.y >= bar.y + bar.height && tile.y + tile.height <= box.y + box.height;
		})
		.toBe(true);
});

test('a hand item can be two-handed, takes both hands, and offers a matching item for the other hand', async ({
	page,
	context
}, info) => {
	const posts: string[] = [];
	await context.route('https://api.pixellab.ai/**', (route) => {
		if (route.request().method() === 'POST') posts.push(new URL(route.request().url()).pathname);
		if (new URL(route.request().url()).pathname === '/v2/balance')
			return route.fulfill({
				json: {
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 },
					credits: { type: 'usd', usd: 0 }
				}
			});
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'synthetic-two-handed-key');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	// An editable copy of the demo with a second hand item (the sword's art in the Off hand), worn with the sword.
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath);
		const projectPath = '/src/lib/store/project.ts',
			project = await import(projectPath);
		const dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		await s.copyDemo();
		const ctx = await project.loadProject(s.doc.id),
			m = ctx.rec.manifest;
		const sword = m.items.find((i: { slot: string }) => i.slot === 'main_hand');
		m.items.push({
			...structuredClone(sword),
			id: 'round_shield',
			name: 'Round shield',
			slot: 'off_hand',
			materials: []
		});
		const slotsPath = '/src/lib/items/slots.ts',
			slots = await import(slotsPath);
		const offHand = slots.slotLadder(m.rig).find((slot: { id: string }) => slot.id === 'off_hand');
		m.slots.push(offHand, slots.createSlot('spare_shield', offHand, 'Spare shield'));
		m.items.push({
			...structuredClone(sword),
			id: 'spare_round_shield',
			name: 'Spare round shield',
			slot: 'spare_shield',
			materials: []
		});
		await db.put('projects', ctx.rec.id, ctx.rec);
		await s.openProject(ctx.rec.id);
		s.pick(sword.id);
		s.pick('round_shield');
	});
	const main = section(page, 'Main hand'),
		off = section(page, 'Off hand');
	const sword = main.getByRole('button', { name: /^Steel longsword(,|$)/ }),
		shield = off.getByRole('button', { name: /^Round shield(,|$)/ });
	await equipmentGroup(page, 'Main hand');
	await expect(sword).toHaveAttribute('aria-pressed', 'true');
	await expect(shield).toHaveAttribute('aria-pressed', 'true');

	// Two hands and the other hand's copy are rare setup: Details has them, not the tile menu.
	await main.getByRole('button', { name: 'More options for Steel longsword', exact: true }).click();
	await expectAnchoredMenu(page);
	await expect(itemMenu(page).getByRole('menuitemcheckbox', { name: 'Two-handed' })).toHaveCount(0);
	await expect(itemMenu(page).getByRole('menuitem', { name: /^Make one for the/ })).toHaveCount(0);
	await page.keyboard.press('Escape');
	let details = await openItemDetails(page, 'Steel longsword');
	// Moves without its frames: a held item follows its hand and turns with the forearm by default; Hide is one choice away.
	await openItemSection(details, 'Moves & States');
	const follow = details.getByRole('radiogroup', {
		name: 'When a move has no frames for this item',
		exact: true
	});
	const turn = details.getByRole('switch', { name: 'Turn with forearm', exact: true });
	await expect(follow.getByRole('radio', { name: 'Follow right hand', exact: true })).toBeChecked();
	await expect(turn).toBeChecked();
	await follow.getByRole('radio', { name: 'Hide', exact: true }).check();
	await expect(turn).toHaveCount(0);
	// The choice can be undone, and it is saved with the character.
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await page
		.getByRole('button', {
			name: 'Undo Change Steel longsword in moves without frames',
			exact: true
		})
		.click();
	details = await openItemDetails(page, 'Steel longsword');
	await openItemSection(details, 'Moves & States');
	await expect(follow.getByRole('radio', { name: 'Follow right hand', exact: true })).toBeChecked();
	await follow.getByRole('radio', { name: 'Hide', exact: true }).check();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await reloadStudio(page);
	details = await openItemDetails(page, 'Steel longsword');
	await openItemSection(details, 'Moves & States');
	await expect(follow.getByRole('radio', { name: 'Hide', exact: true })).toBeChecked();
	await details.getByRole('button', { name: 'Use category default', exact: true }).click();
	await expect(turn).toBeChecked();
	await expect(
		details.getByRole('button', { name: 'Use category default', exact: true })
	).toHaveCount(0);
	await openItemSection(details, 'Outfit');
	let twoHanded = details.getByRole('switch', { name: 'Two-handed', exact: true });
	await expect(twoHanded).not.toBeChecked();
	const otherHandCopy = (slot: string) =>
		details.getByRole('button', { name: new RegExp(`^Make one for the ${slot}`) });
	await expect(otherHandCopy('Off hand')).toBeVisible();

	// Switching it on while worn takes the other hand's item off, says so, and Undo brings it back.
	await twoHanded.check();
	await expect(twoHanded).toBeChecked();
	await expect(
		page.getByText('Took off Round shield: Steel longsword is two-handed')
	).toBeVisible();
	await expect(otherHandCopy('Off hand')).toBeVisible();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(shield).toHaveAttribute('aria-pressed', 'false');
	await expect(sword).toHaveAttribute('aria-pressed', 'true');
	await expect(off).toContainText('Held by Steel longsword (two-handed).');
	// Its tile says so with a grip icon, which its ⋮ explains.
	await expect(sword).toHaveAccessibleName(/^Steel longsword, two-handed/);
	await expect(sword.locator('.tile-status[data-kind="twoHanded"]')).toHaveAttribute(
		'title',
		'Uses both hands.'
	);
	await main.getByRole('button', { name: 'More options for Steel longsword', exact: true }).click();
	await expect(itemMenu(page).locator('.item-menu-marks')).toContainText('Uses both hands.');
	await page.keyboard.press('Escape');

	// Putting something in the other hand takes the two-handed item off.
	await shield.click();
	await expect(shield).toHaveAttribute('aria-pressed', 'true');
	await expect(sword).toHaveAttribute('aria-pressed', 'false');
	await expect(page.getByText('Took off Steel longsword (two-handed)')).toBeVisible();
	await expect(off).not.toContainText('Held by');
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect(sword).toHaveAttribute('aria-pressed', 'true');
	await expect(shield).toHaveAttribute('aria-pressed', 'false');

	// The switch is undoable and off again offers the other hand.
	await page.getByRole('button', { name: /^Undo/ }).click();
	await expect(shield).toHaveAttribute('aria-pressed', 'true');
	await expect(off).not.toContainText('Held by');

	// Make one for the other hand opens New item for that hand with the same description; the Off hand item offers
	// the Main hand.
	details = await openItemDetails(page, 'Round shield');
	await openItemSection(details, 'Outfit');
	await expect(otherHandCopy('Main hand')).toBeVisible();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	details = await openItemDetails(page, 'Steel longsword');
	await openItemSection(details, 'Outfit');
	await otherHandCopy('Off hand').click();
	const sheet = creationPanel(page, 'New item');
	await expect(
		sheet
			.getByRole('radiogroup', { name: 'Slot', exact: true })
			.getByRole('radio', { name: 'Off hand', exact: true })
	).toBeChecked();
	const prompt = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath);
		return s.store.project.manifest.items.find((i: { slot: string }) => i.slot === 'main_hand')
			.prompt;
	});
	await expect(sheet.getByRole('textbox', { name: 'Describe the item', exact: true })).toHaveValue(
		prompt
	);
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(sheet).toHaveCount(0);

	// On again from Details.
	details = await openItemDetails(page, 'Steel longsword');
	await openItemSection(details, 'Outfit');
	twoHanded = details.getByRole('switch', { name: 'Two-handed', exact: true });
	await twoHanded.check();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(shield).toHaveAttribute('aria-pressed', 'false');

	// An outfit keeps the Main hand even when only its Off hand differs from what is worn, and still counts as current.
	const outfit = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath);
		const p = {
			id: 'both-hands',
			name: 'Both hands',
			items: { ...s.doc.items, off_hand: 'round_shield' },
			variants: { ...s.doc.variants }
		};
		s.applyPreset(p);
		return { main: s.doc.items.main_hand, off: s.doc.items.off_hand, same: s.sameOutfit(p) };
	});
	expect(outfit).toEqual({ main: 'sword_steel', off: null, same: true });

	// An item put on by Keep it that needs the other hand is one undoable edit.
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath);
		await s.openProject(s.doc.id, { wear: 'round_shield' });
	});
	await expect(shield).toHaveAttribute('aria-pressed', 'true');
	await expect(sword).toHaveAttribute('aria-pressed', 'false');
	await page.getByRole('button', { name: 'Undo Wear Round shield', exact: true }).click();
	await expect(sword).toHaveAttribute('aria-pressed', 'true');
	await expect(shield).toHaveAttribute('aria-pressed', 'false');

	details = await openItemDetails(page, 'Steel longsword');
	await openItemSection(details, 'Outfit');
	const oppositeHand = details.getByRole('switch', { name: 'Two-handed', exact: true });
	await expect(details.getByRole('switch', { name: 'Spare shield', exact: true })).toHaveCount(0);
	await expect(oppositeHand).toBeChecked();
	await oppositeHand.uncheck();
	await expect(oppositeHand).not.toBeChecked();
	await oppositeHand.check();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	expect(posts).toEqual([]);
});

async function copyDemoForRowActions(page: Page) {
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Make editable copy', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Adventurer copy', exact: true })).toBeVisible();
}

test('Outfits, Moves and States give names room until More is visible on desktop', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('pixeldoll.agentKey', 'off'));
	await openStudio(page, '/#/');
	await copyDemoForRowActions(page);
	for (const tab of ['Outfits', 'Moves', 'States'] as const) {
		await equipmentMode(page, tab);
		const row = page.locator('.equipment-scroll .character-entry:visible').first();
		const pick = row.locator(':is(.row, .move-row)');
		const title = pick.locator('.move-text > b');
		const more = row.locator('.character-more');
		await page.mouse.move(0, 0);
		await expect(more).toHaveCSS('opacity', '0');
		await expect(title).toHaveCSS('text-overflow', 'ellipsis');
		const idleWidth = (await title.boundingBox())!.width;
		const rowBounds = await pick.boundingBox();

		await title.hover();
		await expect(more).toHaveCSS('opacity', '1');
		const shown = (await title.boundingBox())!;
		const moreBounds = (await more.boundingBox())!;
		expect(shown.width).toBeLessThan(idleWidth);
		expect(shown.x + shown.width).toBeLessThanOrEqual(moreBounds.x);
		expect(await pick.boundingBox()).toEqual(rowBounds);

		await page.mouse.move(0, 0);
		await expect(more).toHaveCSS('opacity', '0');
		expect((await title.boundingBox())!.width).toBe(idleWidth);

		await page.keyboard.press('Tab');
		await pick.focus();
		await expect(more).toHaveCSS('opacity', '1');
		expect((await title.boundingBox())!.width).toBe(shown.width);
		await page.keyboard.press('Tab');
		await expect(more).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(more).toHaveAttribute('aria-expanded', 'true');
		await expect(more).toHaveCSS('opacity', '1');
		expect((await title.boundingBox())!.width).toBe(shown.width);
		await page.keyboard.press('Escape');
		await expect(more).toBeFocused();
		await expect(more).toHaveCSS('opacity', '1');
		expect((await title.boundingBox())!.width).toBe(shown.width);
	}
});

test.describe('row and tile actions on a touch screen', () => {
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
		await openStudio(page, '/#/');
		const tile = section(page, 'Head')
			.getByRole('button', { name: /^More options for / })
			.first();
		await expect(tile).toHaveCSS('opacity', '1');
		await copyDemoForRowActions(page);
		for (const tab of ['Outfits', 'Moves', 'States'] as const) {
			await equipmentMode(page, tab);
			const row = page.locator('.equipment-scroll .character-entry:visible').first();
			const more = row.locator('.character-more');
			await expect(more).toHaveCSS('opacity', '1');
			const title = (await row.locator('.move-text > b').boundingBox())!;
			expect(title.x + title.width).toBeLessThanOrEqual((await more.boundingBox())!.x);
			await more.tap();
			await expect(more).toHaveAttribute('aria-expanded', 'true');
			await page.keyboard.press('Escape');
			await expect(more).toHaveAttribute('aria-expanded', 'false');
		}
		expect(
			await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)
		).toBe(false);
	});
});

test('Fix frames: download, edit, review, replace, Undo and Restore for an item and the body, offline', async ({
	page,
	context
}, info) => {
	await context.route('https://*.pixellab.ai/**', (route) => route.abort());
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = (await import(p)) as typeof import('../../src/studio/state.svelte.ts');
		await s.copyDemo();
	});
	const pixels = (anim: string, itemId: string) =>
		page.evaluate(
			async ([anim, itemId]) => {
				const s = await import('/src/studio/state.svelte.ts' as string),
					fix = await import('/src/lib/frames/fix.ts' as string);
				return Array.from(fix.frameSheets(s.store.project, itemId, anim)[0].image.data as number[]);
			},
			[anim, itemId]
		);
	const original = await pixels('walk', 'helmet_steel');
	// An item's Fix frames is in its details, under Quality.
	const openItemFixFrames = async () => {
		const details = await openItemDetails(page, 'Steel helmet');
		await openItemSection(details, 'Quality');
		await details.getByRole('button', { name: /^Fix frames/ }).click();
	};

	await openItemFixFrames();
	const sheet = page.getByRole('dialog', { name: 'Fix frames' });
	await sheet.getByRole('combobox', { name: 'Move' }).selectOption('walk');
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		sheet.getByRole('button', { name: 'Download PNG' }).click()
	]);
	expect(download.suggestedFilename()).toBe('Adventurer copy - Steel helmet - Walk.png');
	const png = await decodePngBytes(readFileSync((await download.path())!));
	expect([png.w, png.h]).toEqual([512, 256]);
	const edit = (x: number, y: number) => {
		const data = new Uint8ClampedArray(png.data);
		data.set([214, 60, 190, 255], (y * png.w + x) * 4);
		return encodePngBytes({ ...png, data });
	};
	const importPng = async (bytes: Uint8Array, name = 'edited.png') =>
		sheet.locator('input[type=file]').setInputFiles({
			name,
			mimeType: 'image/png',
			buffer: Buffer.from(bytes)
		});

	// Paste imports the clipboard image like a chosen file.
	await page.evaluate(() => {
		navigator.clipboard.read = async () => {
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = 10;
			const png = await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!)));
			return [new ClipboardItem({ 'image/png': png })];
		};
	});
	await sheet.getByRole('button', { name: 'Paste from clipboard', exact: true }).click();
	await expect(sheet.getByRole('alert')).toContainText('This PNG is 10×10 px');
	await importPng(await encodePngBytes(makeImg(10, 10)));
	await expect(sheet.getByRole('alert')).toContainText('need 512×256 px');

	await importPng(await edit(3 * 64 + 31, 12));
	const review = page.getByRole('dialog', { name: 'Review frames' });
	await expect(review).toContainText('1 frame changed');
	await expect(review).toContainText("1 new color won't change with Recolor.");
	await review.getByRole('button', { name: /^Replace 1 frame/ }).click();
	await expect(sheet).toContainText('Restore original · 1');
	expect(await pixels('walk', 'helmet_steel')).not.toEqual(original);
	// The notice body is inert: only its Undo button reverts the import.
	const toast = page.locator('.bu-toast-region');
	await toast.locator('.bu-notice-content').click();
	expect(await pixels('walk', 'helmet_steel')).not.toEqual(original);
	await toast.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect.poll(() => pixels('walk', 'helmet_steel')).toEqual(original);
	// Redo makes the import again, from the history it went to.
	await sheet.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(page.locator('.header-redo')).toHaveAccessibleName('Redo Fix frames');
	await page.locator('.header-redo').click();
	await expect.poll(() => pixels('walk', 'helmet_steel')).not.toEqual(original);
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const exportSheet = page.getByRole('dialog', { name: 'Export', exact: true });
	await exportSheet.getByRole('radio', { name: /PNG \+ JSON/ }).click();
	await exportSheet.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
	const [editedZip] = await Promise.all([
		page.waitForEvent('download'),
		exportSheet.getByRole('button', { name: /^Download ZIP/ }).click()
	]);
	const { readCharacterZip } = await import('../../src/lib/store/import.ts');
	const editable = await readCharacterZip(new Uint8Array(readFileSync((await editedZip.path())!)));
	expect(
		editable.project.manifest.items.find(({ id }) => id === 'helmet_steel')?.frameEdits
	).toHaveLength(1);
	await expect(exportSheet).toHaveCount(0);
	await page.locator('.header-undo').click();
	await expect.poll(() => pixels('walk', 'helmet_steel')).toEqual(original);
	await openItemFixFrames();
	await sheet.getByRole('combobox', { name: 'Move' }).selectOption('walk');

	await importPng(await edit(3 * 64 + 31, 12));
	await review.getByRole('button', { name: /^Replace 1 frame/ }).click();
	await expect(sheet.getByRole('button', { name: 'Restore original · 1' })).toBeVisible();
	await page.reload();
	await expect(page.locator('.name-text')).toHaveText('Adventurer copy');
	await page.getByRole('button', { name: 'More options for Steel helmet' }).click();
	await page.getByRole('menuitem', { name: /^View and edit/ }).click();
	const itemPane = page.locator('dialog.item-detail[open]');
	await openItemSection(itemPane, 'Quality');
	await itemPane.getByRole('button', { name: /^Fix frames/ }).click();
	await sheet.getByRole('combobox', { name: 'Move' }).selectOption('walk');
	await sheet.getByRole('button', { name: 'Restore original · 1' }).click();
	await page.getByRole('alertdialog').getByRole('button', { name: 'Restore', exact: true }).click();
	await expect(sheet.getByText('Restored 1 original frame.')).toBeVisible();
	expect(await pixels('walk', 'helmet_steel')).toEqual(original);
	await sheet.getByRole('button', { name: 'Close', exact: true }).click();
	// Restoring is one history step: Undo brings the edited frame back and Redo restores it again.
	await expect(page.locator('.header-undo')).toHaveAccessibleName('Undo Restore originals');
	await page.locator('.header-undo').click();
	await expect.poll(() => pixels('walk', 'helmet_steel')).not.toEqual(original);
	await page.locator('.header-redo').click();
	await expect.poll(() => pixels('walk', 'helmet_steel')).toEqual(original);

	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk' }).click();
	await openClipTool(page, /^Fix frames/);
	await expect(sheet.getByRole('combobox', { name: 'Frames of' })).toHaveValue('base');
	const body = await pixels('walk', 'base');
	const bodyPng = { w: 512, h: 256, data: new Uint8ClampedArray(body) };
	bodyPng.data.set([40, 200, 240, 255], (20 * 512 + 30) * 4);
	await importPng(await encodePngBytes(bodyPng), 'adventurer-body-walk.png');
	await expect(review).toContainText('Items fitted to these body frames stay worn');
	await review.getByRole('button', { name: /^Replace 1 frame/ }).click();
	await expect(sheet).toContainText('Restore original · 1');
	const fitted = await page.evaluate(async () => {
		const s = await import('/src/studio/state.svelte.ts' as string),
			m = s.store.project.manifest;
		return {
			stale: m.items.filter((i: { baseHash: string }) => i.baseHash !== m.rig.baseHash).length,
			worn: s.doc.items.head
		};
	});
	expect(fitted).toEqual({ stale: 0, worn: 'helmet_steel' });
});

test('a deleted item comes back from the notice, the history and the Trash after a reload', async ({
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
	await openStudio(page, '/#/');
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	await page.getByRole('textbox', { name: 'Describe the item', exact: true }).waitFor();
	await page.getByRole('button', { name: /^Back to / }).click();
	await pickItem(page, 'Red cape');
	const tile = () =>
		page.locator('.equipment-scroll .item-tile').getByText('Red cape', { exact: true });

	async function deleteItem() {
		const inspector = await selectedItemDetails(page);
		await inspector.getByRole('button', { name: 'Item actions', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
		const alert = page.getByRole('alertdialog', { name: /^Move .+ to Trash\?$/ });
		await alert.getByRole('button', { name: 'Move to Trash', exact: true }).click();
		await expect(alert).toHaveCount(0);
	}

	// The notice takes it back.
	await deleteItem();
	await expect(tile()).toHaveCount(0);
	const notice = page.locator('.toast');
	await expect(notice).toContainText('Moved Red cape to Trash');
	await notice.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(tile()).toHaveCount(1);

	// The history takes it back too, without a reload.
	await deleteItem();
	await expect(tile()).toHaveCount(0);
	await page.keyboard.press('Control+z');
	await expect(tile()).toHaveCount(1);

	// When storage refuses, the item stays and the notice names it, over another notice that still offers Undo.
	const fromMenu = async (name: string) => {
		await page
			.locator('.equipment-scroll .item-tile')
			.getByText(name, { exact: true })
			.click({ button: 'right' });
		await itemMenu(page).getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
		await page
			.getByRole('alertdialog', { name: `Move ${name} to Trash?`, exact: true })
			.getByRole('button', { name: 'Move to Trash', exact: true })
			.click();
	};
	await fromMenu('Leather vest');
	await expect(notice).toContainText('Moved Leather vest to Trash');
	await page.evaluate(() => {
		const { put } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.put = function (value, key) {
			const items: { name: string }[] | undefined = value?.manifest?.items;
			if (this.name === 'projects' && items && !items.some(({ name }) => name === 'Red cape')) {
				IDBObjectStore.prototype.put = put;
				throw new DOMException('The database connection is closing.', 'InvalidStateError');
			}
			return put.call(this, value, key);
		};
	});
	await fromMenu('Red cape');
	await expect(notice).toContainText("Red cape wasn't moved to Trash. Try again.");
	await expect(page.getByRole('button', { name: /^Red cape/, pressed: true })).toBeVisible();
	await notice
		.getByRole('alert')
		.getByRole('button', { name: 'Dismiss notification', exact: true })
		.click();
	await fromMenu('Red cape');
	await expect(notice).toContainText('Moved Red cape to Trash');
	await notice.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(tile()).toHaveCount(1);

	// Reading the character back would lose edits storage refused, so the item waits for them; a retry saves both.
	await page.evaluate(() => {
		const { put } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.put = function (value, key) {
			if (this.name === 'projects')
				throw new DOMException('The database connection is closing.', 'InvalidStateError');
			return put.call(this, value, key);
		};
		Object.assign(window, { restorePut: () => (IDBObjectStore.prototype.put = put) });
	});
	const helmet = page.getByRole('button', { name: /^Steel helmet/ });
	await helmet.first().click();
	await expect(helmet).toHaveAttribute('aria-pressed', 'false');
	await fromMenu('Red cape');
	await expect(notice).toContainText('Your latest changes could not be saved.');
	await expect(tile()).toHaveCount(1);
	await page.evaluate(() => (window as unknown as { restorePut: () => void }).restorePut());
	await notice
		.getByRole('alert')
		.getByRole('button', { name: 'Dismiss notification', exact: true })
		.click();
	await fromMenu('Red cape');
	await expect(notice).toContainText('Moved Red cape to Trash');
	await expect(helmet).toHaveAttribute('aria-pressed', 'false');
	await notice.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(tile()).toHaveCount(1);

	// After a reload the notice and the history are gone; the Library still has it.
	await fromMenu('Red cape');
	await expect(tile()).toHaveCount(0);
	await reloadStudio(page);
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await page.getByRole('button', { name: 'Settings', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	await settings.getByRole('button', { name: 'Library', exact: true }).click();
	await settings.getByRole('button', { name: 'Trash', exact: true }).click();
	const recently = settings.getByRole('region', { name: 'Trash', exact: true });
	await expect(recently).toContainText('Red cape');
	// A single keyboard activation restores a recoverable row.
	const row = recently.getByRole('button', { name: 'Restore Red cape', exact: true });
	await expect(row.getByText('Restore', { exact: true })).toBeVisible();
	await row.press('Enter');
	await expect(row).toHaveCount(0);
	await expect(page.getByText('Restored Red cape')).toBeVisible();
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(tile()).toHaveCount(1);
});

test('enlarged previews keep padded artwork and can edit an accepted empty item cel', async ({
	page
}, info) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await editableCopy(page, devBaseURL(info));
	const vest = await page.evaluate(async () => {
		const { store } = await import('/src/studio/state.svelte.ts' as string);
		return store.project.manifest.items.find(
			({ name }: { name: string }) => name === 'Leather vest'
		).id as string;
	});
	await oversizedItemFixture(page, vest);
	await page.evaluate(async (id) => {
		const s = await import('/src/studio/state.svelte.ts' as string);
		const db = await import('/src/lib/store/db.ts' as string);
		const { loadProject } = await import('/src/lib/store/project.ts' as string);
		const { cellHash } = await import('/src/lib/rig/rig.ts' as string);
		const { encodePngBytes } = await import('/src/lib/image/pngraw.ts' as string);
		const { rec, project } = await loadProject(s.doc.id);
		const item = rec.manifest.items.find((entry: { id: string }) => entry.id === id);
		const [layer] = item.layers;
		const src = project.images.get(layer.cells.walk.south[0]);
		const image = { ...src, data: src.data.slice() };
		image.data.set([1, 254, 3, 255], (48 * image.w + 3) * 4);
		const hash = await cellHash(image);
		await db.put('blobs', hash.slice(7), new Blob([await encodePngBytes(image)]));
		layer.cells.walk.south[0] = hash;
		for (const part of item.layers) part.cells.walk.south[1] = null;
		item.coverage = undefined;
		const walk = rec.manifest.rig.animations.find(({ id }: { id: string }) => id === 'walk');
		walk.frames.splice(2, 0, { ...walk.frames[1], ms: 179 });
		for (const part of item.layers) {
			(part.cells.walk.west ??= Array(walk.cells).fill(null))[1] = null;
			(part.independentMirrors ??= {})['walk/west/1'] = null;
		}
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
		Object.assign(s.ui, { anim: 'walk', dir: 'south', frame: 0, playing: false });
		const helmet = rec.manifest.items.find(({ name }: { name: string }) => name === 'Steel helmet');
		s.doc.items[helmet.slot] = helmet.id;
		s.doc.drafts[helmet.slot] = 'pending-head';
	}, vest);

	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const clip = page
		.locator('dialog[open]')
		.filter({ has: page.getByRole('heading', { name: 'Walk', exact: true }) });
	await clip
		.getByRole('button', { name: 'More options for Walk facing South', exact: true })
		.click();
	await page.getByRole('menuitem', { name: 'Enlarge', exact: true }).click();
	const viewer = page.locator('dialog.image-viewer[open]');
	const hasPaddedPixel = () =>
		viewer.locator('.viewer-canvas').evaluate((canvas: HTMLCanvasElement) => {
			const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
			for (let i = 0; i < pixels.length; i += 4)
				if (
					pixels[i] === 1 &&
					pixels[i + 1] === 254 &&
					pixels[i + 2] === 3 &&
					pixels[i + 3] === 255
				)
					return true;
			return false;
		});
	await expect.poll(hasPaddedPixel).toBe(true);
	const host = page.getByRole('dialog', { name: /^Image editor/ }).locator('pixiful-editor');
	await viewer.getByRole('button', { name: 'Open in image editor…', exact: true }).click();
	await expect(host.getByRole('combobox', { name: 'Facing' })).toBeVisible();
	expect(
		await host.evaluate(async (node) => {
			const { layers } = (
				await (node as import('pixiful').PixelEditorElement).getController()
			).getState();
			return layers.find(({ name }) => name === 'Steel helmet')?.visible;
		})
	).toBe(true);
	await host.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await viewer.getByRole('button', { name: 'Close', exact: true }).click();
	await clip.getByRole('button', { name: 'Close', exact: true }).click();
	await page.evaluate(async () => {
		const { doc } = await import('/src/studio/state.svelte.ts' as string);
		for (const [slot, id] of Object.entries(doc.drafts))
			if (id === 'pending-head') delete doc.drafts[slot];
	});

	const details = await openItemDetails(page, 'Leather vest');
	await openItemSection(details, 'Outfit');
	await details.locator('[data-trail="itemPane.openOutfit"]').click();
	await page.getByRole('menuitem', { name: 'Enlarge', exact: true }).click();
	await expect.poll(hasPaddedPixel).toBe(true);
	await viewer.getByRole('button', { name: 'Close', exact: true }).click();

	await details
		.getByRole('button', { name: 'More options for Leather vest facing South', exact: true })
		.click();
	await page.getByRole('menuitem', { name: 'Enlarge', exact: true }).click();
	await viewer.locator('.sheet-title').press('.');
	await viewer.locator('.sheet-title').press('.');
	await expect(viewer.locator('.viewer-missing')).toBeVisible();
	await viewer.getByRole('button', { name: 'Open in image editor…', exact: true }).click();
	const readTarget = () =>
		host.evaluate(async (node) => {
			const controller = await (node as import('pixiful').PixelEditorElement).getController();
			const { activeOccurrence, layers, target } = controller.getState();
			const cel = controller.readCel(target);
			return {
				occurrence: activeOccurrence,
				layer: layers.find(({ id }) => id === target.layerId)?.name,
				writable: cel?.writable,
				data: cel?.data.toString(),
				empty: !cel?.data.some((value, i) => i % 4 === 3 && value > 0)
			};
		});
	await expect
		.poll(readTarget)
		.toMatchObject({ occurrence: 2, layer: 'Leather vest', writable: true, empty: true });
	const canvas = host.getByRole('application');
	await canvas.press('Enter');
	await canvas.press('Enter');
	await expect.poll(async () => (await readTarget()).empty).toBe(false);
	const painted = await readTarget();
	const save = host.getByRole('button', { name: 'Save', exact: true });
	await save.click();
	await expect(save).toHaveAccessibleDescription(/Saved to Adventurer/);
	const close = host.getByRole('button', { name: 'Close Pixiful', exact: true });
	await close.click();
	await viewer.getByRole('button', { name: 'Open in image editor…', exact: true }).click();
	await expect.poll(readTarget).toEqual(painted);

	const facing = host.getByRole('combobox', { name: 'Facing' });
	await facing.selectOption({ label: 'East' });
	const east = await readTarget();
	await facing.selectOption({ label: 'West' });
	const frames = host.getByRole('listbox', { name: /frames$/i });
	if (!(await frames.isVisible())) await host.getByRole('button', { name: 'Animate' }).click();
	await frames.getByRole('option').nth(2).click();
	await expect
		.poll(readTarget)
		.toMatchObject({ occurrence: 2, layer: 'Leather vest', writable: true, empty: true });
	await canvas.press('Enter');
	await canvas.press('Enter');
	await expect.poll(async () => (await readTarget()).empty).toBe(false);
	const west = await readTarget();
	await facing.selectOption({ label: 'East' });
	await expect.poll(readTarget).toEqual(east);
	await save.click();
	await expect(save).toHaveAccessibleDescription(/Saved to Adventurer/);
	await close.click();
	await viewer.getByRole('button', { name: 'Open in image editor…', exact: true }).click();
	await facing.selectOption({ label: 'West' });
	if (!(await frames.isVisible())) await host.getByRole('button', { name: 'Animate' }).click();
	await frames.getByRole('option').nth(2).click();
	await expect.poll(readTarget).toEqual(west);
});

test('item, move and State menus open their artwork in the image editor', async ({ page }) => {
	await editableCopy(page);
	const editor = page.getByRole('dialog', { name: /^Image editor/ }).locator('pixiful-editor');
	const open = page.getByRole('menuitem', { name: 'Open in image editor…', exact: true });
	const close = () => editor.getByRole('button', { name: 'Close Pixiful', exact: true }).click();

	const more = section(page, 'Head').getByRole('button', {
		name: 'More options for Wizard hat',
		exact: true
	});
	await more.click();
	await open.click();
	await expect(editor.getByRole('combobox', { name: 'Animation' })).toBeVisible();
	await close();
	await expect(more).toBeFocused();

	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await open.click();
	await expect(
		editor.getByRole('combobox', { name: 'Animation' }).locator('option:checked')
	).toHaveText('Walk');
	await close();

	// Standing is the read-only reference pose: the row stays in place, says why and what changes a look everywhere.
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'More actions for Standing', exact: true }).click();
	const locked = page.getByRole('menuitem', { name: /^Open in image editor…/ });
	await expect(locked).toHaveAttribute('aria-disabled', 'true');
	await expect(locked).toHaveAccessibleDescription(
		'Standing is the reference pose and can’t be changed here. To give new moves a new look, use Make copy with new look'
	);
	await locked.dispatchEvent('click');
	await expect(editor).toHaveCount(0);
});

test('a saved character opens the image editor on mobile without Developer mode', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await editableCopy(page);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const details = page.locator('dialog[open]').filter({
		has: page.getByRole('heading', { name: 'Walk', exact: true })
	});
	await details.getByRole('heading', { name: 'Frames & quality', exact: true }).click();
	const editBody = details.getByRole('button', { name: 'Open in image editor…', exact: true });
	await expect(editBody).toHaveText('Open in image editor…');
	await editBody.click();
	const editor = page.getByRole('dialog', { name: /^Image editor/ });
	await expect(
		editor.locator('pixiful-editor').getByRole('combobox', { name: 'Facing' })
	).toBeVisible();
	await editor
		.locator('pixiful-editor')
		.getByRole('button', { name: 'Close Pixiful', exact: true })
		.click();

	await page.emulateMedia({ reducedMotion: 'reduce' });
	const south = details.getByRole('button', {
		name: 'More options for Walk facing South',
		exact: true
	});
	await south.click();
	const menu = page.getByRole('menu', { name: 'More options for Walk facing South', exact: true });
	await expect(menu.getByRole('menuitem', { name: 'Enlarge', exact: true })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(south).toBeFocused();
	await south.click();
	await expect(menu.getByRole('menuitem')).toHaveText(['Enlarge', 'Open in image editor…']);
	await menu.getByRole('menuitem', { name: 'Open in image editor…', exact: true }).click();
	await expect(
		editor
			.locator('pixiful-editor')
			.getByRole('combobox', { name: 'Facing' })
			.locator('option:checked')
	).toHaveText('South');
	await editor
		.locator('pixiful-editor')
		.getByRole('button', { name: 'Close Pixiful', exact: true })
		.click();
	await expect(south).toBeFocused();
	await south.click();
	await menu.getByRole('menuitem', { name: 'Enlarge', exact: true }).click();
	const preview = page.locator('dialog.image-viewer[open]');
	await preview.locator('.sheet-title').press('.');
	const target = preview.getByRole('button', { name: 'Open in image editor…', exact: true });
	await target.click();
	const host = editor.locator('pixiful-editor');
	await expect(host.getByRole('combobox', { name: 'Facing' }).locator('option:checked')).toHaveText(
		'South'
	);
	const editTarget = await host.evaluate(async (node) => {
		const editor = node as import('pixiful').PixelEditorElement;
		const { activeOccurrence, layers, target } = (await editor.getController()).getState();
		return {
			occurrence: activeOccurrence,
			layer: layers.find(({ id }) => id === target.layerId)?.name,
			gearVisible: layers.some(({ name, visible }) => name.startsWith('Steel longsword') && visible)
		};
	});
	expect(editTarget).toEqual({ occurrence: 1, layer: 'Body', gearVisible: true });
	await host.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(target).toBeFocused();
	await preview.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(south).toBeFocused();
	await details.getByRole('button', { name: 'Close', exact: true }).click();

	await inspectStage(page);
	const inspection = page.locator('dialog.inspection-sheet');
	const bar = inspection.getByRole('toolbar', { name: 'Preview controls' });
	// Worn equipment keeps its Edit on Standing, where only the body's pixels are read-only.
	await bar.getByRole('combobox', { name: 'Move', exact: true }).selectOption('default');
	const standingSouth = inspection.getByRole('button', {
		name: 'More options for Standing facing South',
		exact: true
	});
	await standingSouth.click();
	const standingMenu = inspection.getByRole('menu', {
		name: 'More options for Standing facing South',
		exact: true
	});
	await expect(standingMenu.getByRole('menuitem')).toHaveText(['Enlarge', 'Open in image editor…']);
	await page.keyboard.press('Escape');
	await expect(standingSouth).toBeFocused();
	// Selecting Walk resets the frame, but playback can tick before the Next click.
	const pause = bar.getByRole('button', { name: 'Pause', exact: true });
	if (await pause.count()) await pause.click();
	await bar.getByRole('combobox', { name: 'Move', exact: true }).selectOption('walk');
	await expect(bar.getByText('Frame 1 of 8', { exact: true })).toBeVisible();
	await bar.getByRole('button', { name: 'Next frame', exact: true }).click();
	await bar.getByRole('button', { name: 'All directions', exact: true }).click();
	const west = inspection.getByRole('button', {
		name: 'More options for Walk facing West',
		exact: true
	});
	await west.click();
	const westMenu = inspection.getByRole('menu', {
		name: 'More options for Walk facing West',
		exact: true
	});
	await expect(westMenu.getByRole('menuitem', { name: 'Enlarge', exact: true })).toBeFocused();
	await page.keyboard.press('.');
	await expect(bar.getByText('Frame 2 of 8', { exact: true })).toBeVisible();
	await expect(westMenu.getByRole('menuitem')).toHaveText(['Enlarge', 'Open in image editor…']);
	await westMenu.getByRole('menuitem', { name: 'Open in image editor…', exact: true }).click();
	await expect(host.getByRole('combobox', { name: 'Facing' }).locator('option:checked')).toHaveText(
		'West'
	);
	await expect
		.poll(() =>
			host.evaluate(async (node) => {
				const editor = node as import('pixiful').PixelEditorElement;
				return (await editor.getController()).getState().activeOccurrence;
			})
		)
		.toBe(1);
	await host.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(west).toBeFocused();

	await west.click();
	await westMenu.getByRole('menuitem', { name: 'Enlarge', exact: true }).click();
	const enlarged = page.locator('dialog.image-viewer[open]');
	const enlargedEdit = enlarged.getByRole('button', { name: 'Open in image editor…', exact: true });
	await enlargedEdit.click();
	await expect(host.getByRole('combobox', { name: 'Facing' }).locator('option:checked')).toHaveText(
		'West'
	);
	await expect
		.poll(() =>
			host.evaluate(async (node) => {
				const { activeOccurrence, layers, target } = (
					await (node as import('pixiful').PixelEditorElement).getController()
				).getState();
				return {
					occurrence: activeOccurrence,
					layer: layers.find(({ id }) => id === target.layerId)?.name
				};
			})
		)
		.toEqual({ occurrence: 1, layer: 'Body' });
	await host.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(enlargedEdit).toBeFocused();
	await enlarged.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(west).toBeFocused();
	await expect(bar.getByText('Frame 2 of 8', { exact: true })).toBeVisible();
});

test('Fix frames opens the selected source cell in the image editor', async ({ page }, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
	});
	await editableCopy(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await page.evaluate(async () => {
		const state = await import('/src/studio/state.svelte.ts' as string);
		const db = await import('/src/lib/store/db.ts' as string);
		const id = state.doc.id;
		await db.update(
			'projects',
			id,
			(record: import('../../src/lib/store/project.ts').StoredProject) => {
				const walk = record.manifest.rig.animations.find(({ id }) => id === 'walk')!;
				walk.frames.unshift({ ...walk.frames[0] });
				return record;
			}
		);
		await state.openProject(id);
	});
	const stageFrames = await page.evaluateHandle(() => {
		const count = { value: 0 };
		const request = window.requestAnimationFrame;
		window.requestAnimationFrame = (frame) => {
			if (frame.name !== 'animate' || !frame.toString().includes('paint.commit()'))
				return request(frame);
			return request((time) => {
				count.value++;
				frame(time);
			});
		};
		return count;
	});
	const countStageFrames = () => stageFrames.evaluate(({ value }) => value);
	await expect.poll(countStageFrames).toBeGreaterThan(0);
	const details = await openItemDetails(page, 'Steel helmet');
	await openItemSection(details, 'Quality');
	// The preview offers the editor through its click menu, not a button of its own.
	await expect(
		details
			.locator('.facing-strip')
			.getByRole('button', { name: 'Open in image editor…', exact: true })
	).toHaveCount(0);
	await details.getByRole('button', { name: /^Fix frames/ }).click();
	const frames = page.getByRole('dialog', { name: 'Fix frames' });
	await frames.getByRole('combobox', { name: 'Move' }).selectOption('walk');
	const opener = frames.getByRole('button', { name: /^Edit east frame 4$/i });
	await opener.click();

	const editor = page.getByRole('dialog', { name: /^Image editor/ });
	const host = editor.locator('pixiful-editor');
	await expect(host.getByRole('combobox', { name: 'Facing' }).locator('option:checked')).toHaveText(
		'East'
	);
	await expect
		.poll(() =>
			host.evaluate(async (node) => {
				const controller = await (node as import('pixiful').PixelEditorElement).getController();
				const { target, tool, frames, layers, activeOccurrence } = controller.getState();
				return {
					frame: frames.find(({ id }) => id === target.frameId)?.key,
					layer: layers.find(({ id }) => id === target.layerId)?.name,
					activeOccurrence,
					tool
				};
			})
		)
		.toEqual({
			frame: JSON.stringify([false, 'walk', 'east', 3]),
			layer: 'Steel helmet',
			activeOccurrence: 4,
			tool: 'move'
		});
	const suspendedAt = await countStageFrames();
	await page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			)
	);
	expect(await countStageFrames()).toBe(suspendedAt);
	await host.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(editor).toHaveCount(0);
	await expect(opener).toBeFocused();
	await expect.poll(countStageFrames).toBeGreaterThan(suspendedAt);
});

test('unified Studio editor publishes range Move, body pixels and a measured joint together', async ({
	page,
	context
}, info) => {
	const apiCalls: string[] = [];
	await context.route('https://*.pixellab.ai/**', (route) => {
		apiCalls.push(route.request().url());
		return route.abort();
	});
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
	});
	await editableCopy(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const fixture = await page.evaluate(async () => {
		const state = (await import(
			'/src/studio/state.svelte.ts' as string
		)) as typeof import('../../src/studio/state.svelte.ts');
		const db = (await import(
			'/src/lib/store/db.ts' as string
		)) as typeof import('../../src/lib/store/db.ts');
		const { LABELS } = (await import(
			'/src/lib/rig/poses.ts' as string
		)) as typeof import('../../src/lib/rig/poses.ts');
		const { unifiedDraftStore } = (await import(
			'/src/lib/frames/unified-draft.ts' as string
		)) as typeof import('../../src/lib/frames/unified-draft.ts');
		const id = state.doc.id;
		const record = await db.update<import('../../src/lib/store/project.ts').StoredProject>(
			'projects',
			id,
			(saved) => {
				if (!saved) throw new Error('Expected a saved fixture.');
				const { rig } = saved.manifest;
				const walk = rig.animations.find((clip) => clip.id === 'walk')!;
				const layer = saved.manifest.items.find(({ id }) => id === rig.baseItem)!.layers[0];
				const east = layer.cells!.walk!.east!;
				layer.cells!['cross-punch'].east = [...layer.cells!['cross-punch'].south!];
				const first = east[0]!;
				const points = LABELS.map((label) => ({
					label,
					x: label === 'RIGHT ARM' ? 0.6 : 0.5,
					y: 0.5
				}));
				(walk.sources ??= {}).east = {
					route: 'import',
					reference: first,
					measured: east.map(() => points),
					keypoints: east.map(() => points),
					provenance: []
				};
				walk.frames.push({ cell: walk.frames[0].cell, ms: 179 });
				(rig.rest ??= {}).east = { image: first, keypoints: points };
				rig.animations.push({
					id: 'qa-state',
					name: 'Ready pose',
					kind: 'state',
					cells: 1,
					frames: [{ cell: 0, ms: 100 }],
					loop: false
				});
				layer.cells!['qa-state'] = { east: [east.find((hash) => hash && hash !== first)!] };
				return saved;
			}
		);
		state.showFrame('walk', 'east', 0);
		for (let i = 0; i < 8; i++)
			await unifiedDraftStore(id).write('outdated artwork', { edits: [], joints: {} });
		return {
			id,
			items: record.manifest.items,
			walk: record.manifest.rig.animations.find(({ id }) => id === 'walk')!
		};
	});
	const details = await openItemDetails(page, 'Steel longsword');
	await openItemSection(details, 'Quality');
	await expect(
		details.getByRole('button', { name: 'Open in image editor…', exact: true })
	).toHaveText('Open in image editor…');
	const opener = details.getByRole('button', { name: 'Adjust alignment', exact: true });
	await expect(opener).toHaveText('Adjust alignment');
	const documentTimeOrigin = await page.evaluate(() => performance.timeOrigin);
	await opener.press('Enter');
	const dialog = page.getByRole('dialog', { name: /^Image editor/ });
	const editor = dialog.locator('pixiful-editor');
	const canvas = editor.getByRole('application');
	const artwork = editor.getByRole('combobox', { name: 'Animation' });
	const facing = editor.getByRole('combobox', { name: 'Facing' });
	const facingLabel = () => facing.locator('option:checked');
	const close = editor.getByRole('button', { name: 'Close Pixiful', exact: true });
	const options = editor
		.getByRole('button', { name: /^(Tool )?Options$/i })
		.filter({ visible: true });
	const moveScope = editor.getByRole('combobox', { name: 'Move layer frames' });
	const chooseJoint = editor.getByRole('combobox', { name: 'Choose a joint' });
	const nudgeRight = editor.getByRole('button', { name: 'Right', exact: true });
	const save = editor.getByRole('button', { name: 'Save', exact: true });
	const draftSaved = /Draft saved\./;
	const showOptions = async (control: Locator) => {
		if (!(await control.isVisible())) await options.click();
		await expect(control).toBeVisible();
	};
	const expectFullscreen = async () => {
		await expect
			.poll(() =>
				dialog.evaluate((node) => {
					const { x, y, width, height } = node.getBoundingClientRect();
					const style = getComputedStyle(node);
					const host = node.querySelector('pixiful-editor')!.getBoundingClientRect();
					return {
						dialog: [x, y, width - innerWidth, height - innerHeight],
						editor: [host.x, host.y, host.width - innerWidth, host.height - innerHeight],
						border: [
							style.borderTopWidth,
							style.borderRightWidth,
							style.borderBottomWidth,
							style.borderLeftWidth
						],
						hasStudioHeader: node.querySelector('.sheet-head') !== null
					};
				})
			)
			.toEqual({
				dialog: [0, 0, 0, 0],
				editor: [0, 0, 0, 0],
				border: ['0px', '0px', '0px', '0px'],
				hasStudioHeader: false
			});
	};
	await expect(facingLabel()).toHaveText('East');
	expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTimeOrigin);
	await expectFullscreen();
	await expect(close).toBeInViewport();
	for (const control of [close, artwork, facing])
		expect(await control.evaluate((node) => node.getRootNode() instanceof ShadowRoot)).toBe(true);
	await expect(editor.getByRole('listbox', { name: 'Frames' })).toBeVisible();
	await expect(artwork.locator('xpath=ancestor::section')).toHaveClass(/timeline/);
	const editorStatus = () =>
		editor.evaluate(async (node) => {
			const c = await (node as import('pixiful').PixelEditorElement).getController();
			const s = c.getState();
			return {
				session: s.sessionId,
				occurrence: s.activeOccurrence,
				clip: s.activeClip,
				layer: s.layers.find(({ id }) => id === s.target.layerId)?.name,
				writable: c.readCel(s.target)?.writable ?? false,
				sequence: s.sequence,
				dirty: s.dirty,
				undo: s.undoLabel
			};
		});
	const session = (await editorStatus()).session;
	const swordLayer = (await editorStatus()).layer;
	expect(swordLayer).toMatch(/^Steel longsword/);
	const jointsTool = editor.getByRole('button', { name: 'Joints', exact: true });
	await expect(jointsTool).toHaveCount(0);
	await artwork.selectOption({ label: 'Ready pose' });
	await expect(facingLabel()).toHaveText('East');
	await expect.poll(async () => (await editorStatus()).clip).toContain('qa-state');
	await artwork.selectOption({ label: 'Walk' });
	await artwork.selectOption({ label: 'Standing reference' });
	await expect.poll(async () => (await editorStatus()).layer).toBe('Body');
	await artwork.selectOption({ label: 'Walk' });
	await expect.poll(async () => (await editorStatus()).layer).toBe(swordLayer);
	const documentMenu = editor.getByRole('button', { name: /^(Document|Main menu): Adventurer/ });
	await expect(documentMenu.locator('.recovery-badge')).toBeHidden();
	await expect(editor.getByRole('button', { name: 'View drafts' })).toHaveCount(0);
	await documentMenu.click();
	await expect(editor.getByRole('menuitem', { name: 'Download current frame as PNG' })).toHaveCount(
		0
	);
	const recoveryRow = editor.getByRole('menuitem', { name: 'Recover work…' });
	await expect(recoveryRow.locator('.recovery-badge')).toHaveCount(0);
	await recoveryRow.click();
	const recovery = editor.getByRole('dialog', { name: 'Recover work' });
	const stale = recovery.getByRole('radio', { name: /Out of date/ }).first();
	await stale.check();
	await expect(recovery.getByRole('button', { name: 'Recover', exact: true })).toBeDisabled();
	await recovery.getByRole('button', { name: 'Discard…', exact: true }).click();
	await editor
		.getByRole('dialog', { name: 'Discard changes?' })
		.getByRole('button', { name: 'Discard', exact: true })
		.click();
	await recovery.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(recovery).toBeHidden();
	const walkSwordHashes = (dx: number) =>
		editor.evaluate(async (node, dx) => {
			const { translate } = (await import(
				'/src/lib/items/items.ts' as string
			)) as typeof import('../../src/lib/items/items.ts');
			const { cellHash } = (await import(
				'/src/lib/rig/rig.ts' as string
			)) as typeof import('../../src/lib/rig/rig.ts');
			const c = await (node as import('pixiful').PixelEditorElement).getController();
			const { frames, layers } = c.getState();
			return Promise.all(
				['Back', 'Front'].map(async (piece) => {
					// A piece drawn on both sides of the body has one row per side ("· Behind Body").
					const base = 'Steel longsword · ' + piece;
					const rows = layers.filter(({ name }) => name === base || name.startsWith(base + ' · '));
					return Promise.all(
						frames
							.filter(({ key }) => key?.startsWith('[false,"walk","east",'))
							.sort((a, b) => JSON.parse(a.key!)[3] - JSON.parse(b.key!)[3])
							.map(async ({ id: frameId }) => {
								const cel = rows
									.map(({ id: layerId }) => c.readCel({ frameId, layerId }))
									.find((part) => part?.data.some((byte, i) => i % 4 === 3 && byte));
								if (!cel) return null;
								const image = { w: cel.width, h: cel.height, data: cel.data };
								return cellHash(dx ? translate(image, dx, 0) : image);
							})
					);
				})
			);
		}, dx);
	const originalSwordHashes = await walkSwordHashes(0);
	const onceLeft = await walkSwordHashes(-1);
	expect(originalSwordHashes[0]).toHaveLength(fixture.walk.cells);
	expect(onceLeft[0][0]).not.toBe(originalSwordHashes[0][0]);
	const flip = editor
		.getByRole('button', { name: 'Flip horizontally', exact: true })
		.filter({ visible: true });
	const layers = editor.getByRole('list', { name: 'Layers' });
	if (!(await layers.isVisible())) await editor.getByRole('button', { name: 'Layers' }).click();
	await layers.getByRole('button', { name: 'Body', exact: true }).click();
	const activePixels = () =>
		editor.evaluate(async (node) => {
			const c = await (node as import('pixiful').PixelEditorElement).getController();
			return c.readCel(c.getState().target)?.data.toString();
		});
	const beforeFlip = await activePixels();
	await showOptions(flip);
	await flip.click();
	await expect.poll(async () => (await editorStatus()).undo).toBe('Flip horizontally');
	expect(await activePixels()).not.toEqual(beforeFlip);
	await canvas.press('Control+z');
	expect(await activePixels()).toEqual(beforeFlip);
	await layers.getByRole('button', { name: swordLayer, exact: true }).click();
	await showOptions(moveScope);
	await expect(moveScope).toHaveValue('current');
	await moveScope.selectOption('all');
	await canvas.press('Space');
	await showOptions(moveScope);
	await expect(moveScope).toHaveValue('all');
	// Pixiful renamed the options trigger while keeping the same details popover.
	const toolOptions = editor
		.getByRole('button', { name: /^(?:Tool options|More options)$/ })
		.filter({ visible: true });
	await toolOptions.click();
	await expect(
		editor.getByText(fixture.walk.cells + ' source frames', { exact: true })
	).toBeVisible();
	await canvas.press('Escape');
	await canvas.press('ArrowLeft');
	await expect.poll(async () => (await editorStatus()).undo).toBe('Move');
	expect(await walkSwordHashes(0)).toEqual(onceLeft);
	await canvas.press('Control+z');
	expect(await walkSwordHashes(0)).toEqual(originalSwordHashes);

	await facing.selectOption({ label: 'West' });
	await expect(editor.getByRole('button', { name: 'Edit East artwork' })).toHaveCount(0);
	await expect(editor.getByRole('button', { name: 'Onion skin' })).toHaveCount(0);
	const originalFrame = await editor.evaluate(async (node) => {
		const host = node as import('pixiful').PixelEditorElement;
		const { blob } = await host.options.imageDownload!.prepare(new AbortController().signal);
		return Array.from(new Uint8Array(await blob.arrayBuffer()));
	});
	await showOptions(moveScope);
	await moveScope.selectOption('all');
	await canvas.press('ArrowRight');
	expect(await walkSwordHashes(0)).toEqual(onceLeft);
	const beforeExport = await editorStatus();
	expect(beforeExport.dirty).toBe(true);
	await page.evaluate(() => {
		// The app allows blob image URLs but its CSP blocks fetching them.
		const original = URL.createObjectURL;
		const blobs = new Map<string, Blob>();
		URL.createObjectURL = (data) => {
			const url = original(data);
			if (data instanceof Blob) blobs.set(url, data);
			return url;
		};
		Reflect.set(window, 'readFramePreview', async (url: string) => {
			URL.createObjectURL = original;
			const blob = blobs.get(url);
			if (!blob) throw new Error('Expected a blob URL for the frame preview.');
			return Array.from(new Uint8Array(await blob.arrayBuffer()));
		});
	});
	await expect(editor.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
	const exportViewport = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 390 });
	await documentMenu.click();
	await editor.getByRole('menuitem', { name: 'Export…', exact: true }).click();
	const frameExport = editor.getByRole('dialog', { name: 'Export', exact: true });
	await expect(frameExport.getByText('Current frame 1', { exact: true })).toBeVisible();
	const preview = frameExport.getByRole('img', { name: 'Image to download' });
	await expect(preview).toBeVisible();
	const previewBytes = await preview.evaluate((image: HTMLImageElement): Promise<number[]> =>
		Reflect.get(window, 'readFramePreview')(image.src)
	);
	const filename = frameExport.getByRole('textbox', { name: 'File name' });
	const download = frameExport.getByRole('button', { name: 'Download', exact: true });
	await expect(filename).toHaveValue('Adventurer copy - Walk - West - 1');
	await expect(filename).toBeInViewport({ ratio: 1 });
	await expect(download).toBeInViewport({ ratio: 1 });
	await filename.fill('edited walk');
	const [frameDownload] = await Promise.all([page.waitForEvent('download'), download.click()]);
	expect(frameDownload.suggestedFilename()).toBe('edited walk.png');
	const downloaded = readFileSync((await frameDownload.path())!);
	expect(downloaded.equals(Buffer.from(previewBytes))).toBe(true);
	expect(downloaded.equals(Buffer.from(originalFrame))).toBe(false);
	await expect(frameExport).toBeHidden();
	expect(await editorStatus()).toEqual(beforeExport);
	await page.setViewportSize(exportViewport);
	await facing.selectOption({ label: 'East' });
	await canvas.press('Control+z');
	expect(await walkSwordHashes(0)).toEqual(originalSwordHashes);

	await showOptions(moveScope);
	await moveScope.selectOption('range');
	await editor.getByRole('combobox', { name: 'First playback frame' }).selectOption({ value: '0' });
	await editor.getByRole('combobox', { name: 'Last playback frame' }).selectOption({ value: '2' });
	await canvas.press('Space');
	await showOptions(moveScope);
	await expect(moveScope).toHaveValue('range');
	await expect(editor.getByRole('combobox', { name: 'Last playback frame' })).toHaveValue('2');
	await toolOptions.click();
	await expect(editor.getByText('3 source frames', { exact: true })).toBeVisible();
	await canvas.press('Escape');
	await canvas.press('ArrowLeft');
	await expect.poll(async () => (await editorStatus()).undo).toBe('Move');
	await artwork.selectOption({ label: 'Cross punch' });
	await facing.selectOption({ label: 'South' });
	await artwork.selectOption({ label: 'Walk' });
	await facing.selectOption({ label: 'East' });
	await showOptions(moveScope);
	await expect(moveScope).toHaveValue('current');
	await artwork.selectOption({ label: 'Cross punch' });
	await expect(facingLabel()).toHaveText('East');
	// The fixture's new State has body artwork and deliberately has no equipment rows.
	await artwork.selectOption({ label: 'Ready pose' });
	await expect.poll(editorStatus).toMatchObject({ layer: swordLayer, writable: false });
	await expect(
		editor.getByRole('status').filter({ hasText: 'This artwork isn’t available to edit.' })
	).toBeVisible();

	const body = editor.getByRole('button', { name: 'Body', exact: true });
	const eraser = editor.locator('button[data-tool="eraser"]');
	await expect(body).toBeVisible();
	await eraser.click();
	const bodyPixel = () =>
		editor.evaluate(async (node) => {
			const c = await (node as import('pixiful').PixelEditorElement).getController();
			const { target, layers } = c.getState();
			const layerId = layers.find(({ name }) => name === 'Body')!.id;
			const cel = c.readCel({ frameId: target.frameId, layerId })!;
			const i = cel.data.findIndex((value, offset) => offset % 4 === 3 && value !== 0) >> 2;
			if (i < 0 || !cel.writable) throw new Error('The body cel must be editable when selected.');
			const { cellHash } = (await import(
				'/src/lib/rig/rig.ts' as string
			)) as typeof import('../../src/lib/rig/rig.ts');
			cel.data.fill(0, i * 4, (i + 1) * 4);
			return {
				...c.documentToClient({
					x: cel.x + (i % cel.width) + 0.5,
					y: cel.y + Math.floor(i / cel.width) + 0.5
				}),
				erasedHash: await cellHash({ w: cel.width, h: cel.height, data: cel.data })
			};
		});
	const protectedPixel = await bodyPixel();
	const beforeRefusal = (await editorStatus()).sequence;
	await page.mouse.click(protectedPixel.x, protectedPixel.y);
	expect((await editorStatus()).sequence).toBe(beforeRefusal);

	await artwork.selectOption({ label: 'Cross punch' });
	await facing.selectOption({ label: 'South' });
	await body.click();
	await expect.poll(editorStatus).toMatchObject({ layer: 'Body', writable: true });
	await expect(jointsTool).toHaveCount(0);
	const point = await bodyPixel();
	await editor.locator('button[data-tool="pencil"]').click();
	await editor.evaluate((node) =>
		(node as import('pixiful').PixelEditorElement).setColor('#01fe02')
	);
	await expect(editor.getByRole('button', { name: 'Fill', exact: true })).toBeVisible();
	await expect(editor.getByRole('button', { name: 'Shapes', exact: true })).toBeVisible();
	await expect(editor.getByRole('button', { name: 'Select', exact: true })).toBeVisible();
	await editor.getByRole('button', { name: /^Colou?rs:/ }).click();
	await expect(editor.getByRole('textbox', { name: /^Hex colou?r$/ })).toBeVisible();
	await expect(
		editor.getByRole('button', { name: /^Add this colou?r to the palette$/ })
	).toBeVisible();
	await page.keyboard.press('Escape');
	await page.mouse.click(point.x, point.y);
	await expect.poll(async () => (await editorStatus()).undo).toMatch(/Draw|Pencil/i);
	await canvas.press('Control+z');

	await eraser.click();
	await page.mouse.click(point.x, point.y);
	await expect.poll(async () => (await editorStatus()).undo).toMatch(/Erase/i);
	await artwork.selectOption({ label: 'Walk' });
	await facing.selectOption({ label: 'East' });
	await editor
		.getByRole('option', {
			name: new RegExp(
				`${fixture.walk.frames.length} of ${fixture.walk.frames.length}:.*same frame as 1`
			)
		})
		.click();
	await expect
		.poll(async () => (await editorStatus()).occurrence)
		.toBe(fixture.walk.frames.length - 1);
	await jointsTool.click();
	await showOptions(chooseJoint);
	await chooseJoint.selectOption('RIGHT ARM');
	await nudgeRight.click();
	await expect.poll(async () => (await editorStatus()).undo).toBe('Adjust joint');
	await artwork.selectOption({ label: 'Standing reference' });
	await expect.poll(async () => (await editorStatus()).clip).toBeNull();
	await artwork.selectOption({ label: 'Walk' });
	await expect
		.poll(async () => (await editorStatus()).occurrence)
		.toBe(fixture.walk.frames.length - 1);
	expect((await editorStatus()).session).toBe(session);
	await canvas.press('Control+z');
	await expect.poll(async () => (await editorStatus()).undo).toMatch(/Erase/i);
	await canvas.press('Control+z');
	await expect.poll(async () => (await editorStatus()).undo).toBe('Move');
	await canvas.press('Control+Shift+z');
	await canvas.press('Control+Shift+z');
	await expect.poll(async () => (await editorStatus()).undo).toBe('Adjust joint');
	await expect(save).toHaveAccessibleDescription(draftSaved);
	// Recoverable artwork stores a bounded preview for the same persisted revision.
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const db = (await import(
					'/src/lib/store/db.ts' as string
				)) as typeof import('../../src/lib/store/db.ts');
				const bucket = await db.get<{ drafts: { preview?: Blob; edits: unknown[] }[] }>(
					'projects',
					'dress-unified-frame-editor:' + id
				);
				const preview = bucket?.drafts.find(
					(draft) => draft.edits.length && draft.preview
				)?.preview;
				if (!preview) return;
				const bytes = new DataView(await preview.arrayBuffer());
				return {
					type: preview.type,
					bounded: Math.max(bytes.getUint32(16), bytes.getUint32(20)) <= 192
				};
			}, fixture.id)
		)
		.toEqual({ type: 'image/png', bounded: true });

	// Native compact chrome leaves the save control reachable at both phone sizes. Use Chromium
	// touch input so the platform owns real pointer capture during pinch and cancellation.
	await page.setViewportSize({ width: 320, height: 568 });
	await expectFullscreen();
	await expect(close).toBeInViewport();
	await expect(save).toBeInViewport();
	await expect(options).toBeInViewport();
	await options.click();
	await expect(chooseJoint).toBeInViewport();
	await page.goBack();
	await expect(chooseJoint).toBeHidden();
	await expect(dialog).toBeVisible();
	await page.setViewportSize({ width: 844, height: 390 });
	await expectFullscreen();
	await expect(save).toBeInViewport();
	await expect(close).toBeInViewport();
	const compactJointOptions = !(await chooseJoint.isVisible());
	await showOptions(chooseJoint);
	await expect(chooseJoint).toBeInViewport();
	if (compactJointOptions) {
		await canvas.press('Escape');
		await expect(dialog).toBeVisible();
	}
	await canvas.focus();
	const gestureState = () =>
		editor.evaluate(async (node) => {
			const c = await (node as import('pixiful').PixelEditorElement).getController();
			const s = c.getState();
			return { zoom: s.zoom, sequence: s.sequence, wrist: c.documentToClient({ x: 39.4, y: 32 }) };
		});
	const cdp = await context.newCDPSession(page);
	const touch = (
		type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
		points: { x: number; y: number; id: number }[]
	) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
	const beforeTouch = await gestureState();
	const { x, y } = beforeTouch.wrist;
	await touch('touchStart', [
		{ x: x - 14, y, id: 1 },
		{ x: x + 14, y, id: 2 }
	]);
	await touch('touchMove', [
		{ x: x - 35, y: y + 8, id: 1 },
		{ x: x + 35, y: y + 8, id: 2 }
	]);
	await touch('touchEnd', []);
	await expect.poll(async () => (await gestureState()).zoom).toBeGreaterThan(beforeTouch.zoom);
	const { wrist } = await gestureState();
	await touch('touchStart', [{ ...wrist, id: 1 }]);
	await touch('touchMove', [{ x: wrist.x + 14, y: wrist.y, id: 1 }]);
	await touch('touchCancel', []);
	expect((await gestureState()).sequence).toBe(beforeTouch.sequence);
	await cdp.detach();
	await page.setViewportSize({ width: 1440, height: 900 });

	const editedBlobKeys = [
		point.erasedHash,
		...onceLeft.flatMap((row, piece) =>
			row.slice(0, 3).filter((hash, cell) => hash && hash !== originalSwordHashes[piece][cell])
		)
	].map((hash) => hash!.slice(7));
	const read = () =>
		page.evaluate(
			async ({ id, blobKeys }) => {
				const db = (await import(
					'/src/lib/store/db.ts' as string
				)) as typeof import('../../src/lib/store/db.ts');
				const rec = (await db.get<import('../../src/lib/store/project.ts').StoredProject>(
					'projects',
					id
				))!;
				const blobs = await Promise.all(blobKeys.map(async (key) => !!(await db.getBlob(key))));
				return { rec, blobs };
			},
			{ id: fixture.id, blobKeys: editedBlobKeys }
		);
	const beforeSave = await read();
	expect(beforeSave.blobs[0]).toBe(false);
	await page.evaluate((bodyBlobKey) => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			const request = put.call(this, value, key);
			if (
				this.name === 'blobs' &&
				key === bodyBlobKey &&
				this.transaction.objectStoreNames.contains('projects')
			) {
				IDBObjectStore.prototype.put = put;
				throw new Error('Synthetic artwork write failure');
			}
			return request;
		};
	}, editedBlobKeys[0]);
	await save.click();
	await expect(save).toHaveAccessibleDescription(/These frames changed/);
	expect(await read()).toEqual(beforeSave);
	await expect(save).toHaveAccessibleDescription(draftSaved);
	await canvas.press('Control+s');
	await expect(save).toHaveAccessibleDescription(/Saved to Adventurer/);
	const { rec: saved, blobs } = await read();
	expect(blobs.every(Boolean)).toBe(true);
	const bodyEdit = saved.manifest.items.find(({ id }) => id === 'base')?.frameEdits?.at(-1);
	expect(bodyEdit).toMatchObject({
		anim: 'cross-punch',
		frames: [expect.objectContaining({ dir: 'south', cell: 0 })]
	});
	const bodyRow = saved.manifest.items.find(({ id }) => id === 'base')!.layers[0].cells!;
	const originalBodyRow = fixture.items.find(({ id }) => id === 'base')!.layers[0].cells!;
	expect(bodyRow).toEqual({
		...originalBodyRow,
		'cross-punch': {
			...originalBodyRow['cross-punch'],
			south: [point.erasedHash, ...originalBodyRow['cross-punch'].south!.slice(1)]
		}
	});
	const savedSword = saved.manifest.items.find(({ id }) => id === 'sword_steel')!;
	const oldSword = fixture.items.find(({ id }) => id === 'sword_steel')!;
	const swordRow = (sword: typeof savedSword, piece: 'fg' | 'bg') =>
		sword.layers.find(({ id }) => id === piece)!.cells!.walk!.east!;
	for (const [index, piece] of (['bg', 'fg'] as const).entries()) {
		expect(swordRow(savedSword, piece)).toEqual([
			...onceLeft[index].slice(0, 3),
			...swordRow(oldSword, piece).slice(3)
		]);
	}
	const walk = saved.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	expect(walk.jointObservations?.east?.[0]?.edits).toEqual([
		{ label: 'RIGHT ARM', x: 0.6 + 1 / saved.manifest.rig.cell.w, y: 0.5 }
	]);
	expect(walk.sources?.east?.measured).toEqual(fixture.walk.sources?.east?.measured);
	const archive = await page.evaluate(async (id) => {
		const { loadProject, readStoredImage } = (await import(
			'/src/lib/store/project.ts' as string
		)) as typeof import('../../src/lib/store/project.ts');
		const { buildExport } = (await import(
			'/src/lib/export/build.ts' as string
		)) as typeof import('../../src/lib/export/build.ts');
		const { readCharacterZip } = (await import(
			'/src/lib/store/import.ts' as string
		)) as typeof import('../../src/lib/store/import.ts');
		const { defaultExportSettings } = (await import(
			'/src/lib/store/export-settings.ts' as string
		)) as typeof import('../../src/lib/store/export-settings.ts');
		const { rec, project } = await loadProject(id);
		const built = await buildExport(project, {
			engine: 'generic',
			baked: false,
			look: project.manifest.presets[0],
			settings: defaultExportSettings(),
			includeEditable: true,
			projectData: { bodyFitting: rec.bodyFitting },
			readFrameArtwork: readStoredImage
		});
		if (built.kind !== 'requested') throw new Error(built.problem);
		const portable = await readCharacterZip(built.zip!);
		const manifest = JSON.parse(
			new TextDecoder().decode(built.entries.find(({ name }) => name === 'manifest.json')!.data)
		);
		const portableRig = portable.project.manifest.rig;
		return {
			bodyHash: portableRig.baseHash,
			points: portableRig.animations.find(({ id }) => id === 'walk')?.jointObservations,
			engineExposesJoints: manifest.rig.animations.some(
				(clip: object) => 'jointObservations' in clip
			)
		};
	}, fixture.id);
	expect(archive).toEqual({
		bodyHash: saved.manifest.rig.baseHash,
		points: walk.jointObservations,
		engineExposesJoints: false
	});
	await page.goBack();
	await expect(dialog).toHaveCount(0);
	await expect(opener).toBeFocused();
	await page.goForward();
	await expect.poll(() => page.evaluate(() => history.state?.frameEditor === true)).toBe(false);
	await expect(dialog).toHaveCount(0);
	await expect(opener).toBeVisible();
	await expect(details.getByRole('button', { name: /^Review fitting/ })).toBeVisible();
	await page.reload();
	const reopened = await read();
	expect(reopened.rec.manifest).toEqual(saved.manifest);
	expect(reopened.blobs).toEqual(blobs);
	expect(apiCalls).toEqual([]);
});

test.describe('bulk Wardrobe Edit on touch', () => {
	test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

	test('touch Edit keeps wearing separate and restores a selection as one batch', async ({
		page
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('pixeldoll.agentKey', 'off');
			localStorage.setItem('pixeldoll.visited', '1');
			localStorage.setItem('pixeldoll.theme', 'dark');
		});
		await openStudio(page, '/#/');
		await newItem(page, 'Head');
		await page.getByRole('button', { name: 'Copy the demo body', exact: true }).tap();
		await page.getByRole('textbox', { name: 'Describe the item', exact: true }).waitFor();
		await page.getByRole('button', { name: /^Back to / }).tap();

		const head = section(page, 'Head');
		const hat = head.getByRole('button', { name: /^Wizard hat/ });
		const helmet = head.getByRole('button', { name: /^Steel helmet/ });
		await hat.tap();
		await expect(hat).toHaveAttribute('aria-pressed', 'true');
		const more = head.getByRole('button', { name: 'More actions for Head', exact: true });
		const edit = page.getByRole('menuitem', { name: 'Select…', exact: true });
		const editBar = page.getByRole('group', { name: 'Edit', exact: true });
		const trash = editBar.getByRole('button', { name: 'Trash…', exact: true });
		const done = editBar.getByRole('button', { name: 'Done', exact: true });
		const keep = editBar.getByRole('button', { name: /^Keep/ });
		const hatBox = head.getByRole('checkbox', { name: /^Wizard hat/ });
		const helmetBox = head.getByRole('checkbox', { name: /^Steel helmet/ });
		await page.locator('[data-rail-equipped]').tap();
		const wornPicker = page.locator('#equipped-picker');
		const stage = page.locator('.world-stage');
		const trigger = page.locator('[data-equipped-slot="head"]');
		await trigger.tap();
		await expect(wornPicker).toBeVisible();
		await trigger.tap();
		await expect(wornPicker).toBeHidden();
		await expect(stage).not.toHaveAttribute('data-gear-mark');
		await trigger.tap();
		await wornPicker.getByRole('button', { name: 'Empty head', exact: true }).tap();
		await expect(stage).toHaveAttribute('data-gear-mark', 'slot:head');
		await wornPicker.getByRole('button', { name: /^Wizard hat/ }).tap();
		await expect(wornPicker).toBeVisible();
		await expect(stage).toHaveAttribute('data-gear-mark', 'hat_wizard');
		await page.touchscreen.tap(2, 2);
		await expect(wornPicker).toBeHidden();
		await expect(stage).not.toHaveAttribute('data-gear-mark');
		await page.locator('[data-equipped-slot="face_acc"]').focus();
		await page.getByRole('button', { name: 'More actions for Equipped', exact: true }).tap();
		await edit.tap();
		const slots = page.locator('.equipped-slots');
		const headSlot = slots.locator('[data-equipped-slot="head"]');
		const headTitle = head.getByRole('heading', { name: 'Head', exact: true });
		const headDot = headTitle.locator('.color-tile-dot');
		await expect(slots.getByRole('checkbox')).toHaveCount(0);
		await expect(headSlot).toHaveAccessibleName('Head items');
		await expect(headSlot).toHaveAccessibleDescription('Head: Wizard hat');
		await expect(headSlot.locator('.color-tile-dot')).toHaveCount(0);
		await expect(headDot).toHaveCount(0);
		const face = slots.getByRole('button', { name: 'Face items', exact: true });
		await expect(face).toBeDisabled();
		await expect(face).toHaveAccessibleDescription('No selectable items');
		// The last visited slot is disabled now, so the grid's one Tab stop moves to a slot that opens.
		await expect(slots.locator('button[tabindex="0"]')).toHaveCount(1);
		await expect(slots.locator('button[tabindex="0"]')).toBeEnabled();
		await headSlot.press('Enter');
		const picker = page.getByRole('dialog', { name: 'Head items', exact: true });
		const pickerHat = picker.getByRole('checkbox', { name: /^Wizard hat/ });
		const pickerHelmet = picker.getByRole('checkbox', { name: /^Steel helmet/ });
		await expect(headSlot).toHaveAttribute('aria-expanded', 'true');
		await expect(pickerHelmet).toBeFocused();
		await expect(pickerHat).toHaveAccessibleName(/wearing/i);
		await expect(trash).toBeDisabled();
		await expect(hatBox).not.toBeChecked();
		await pickerHat.tap();
		await expect(pickerHat).toBeChecked();
		await expect(hatBox).toBeChecked();
		await expect(headSlot.locator('.color-tile-dot')).toBeVisible();
		await expect(headSlot).toHaveAccessibleDescription('Head: Wizard hat. 1 selected');
		await expect(headDot).toBeVisible();
		await expect(headTitle).toHaveAccessibleDescription('1 selected');
		await expect(
			section(page, 'Hair')
				.getByRole('heading', { name: 'Hair', exact: true })
				.locator('.color-tile-dot')
		).toHaveCount(0);
		await expect(page.locator('.overview-tab .color-tile-dot')).toHaveCount(0);
		await pickerHat.press('Escape');
		await expect(picker).toBeHidden();
		await expect(headSlot).toBeFocused();
		await helmetBox.tap();
		await page.locator('[data-rail-equipped]').tap();
		await expect(headSlot).not.toHaveAttribute('data-selected');
		await expect(headSlot).toHaveAccessibleDescription('Head: Wizard hat. 2 selected');
		await expect(headTitle).toHaveAccessibleDescription('2 selected');
		await headSlot.tap();
		await expect(pickerHat).toBeChecked();
		await expect(pickerHelmet).toBeChecked();
		await pickerHat.tap();
		await expect(hatBox).not.toBeChecked();
		await headSlot.tap();
		await expect(picker).toBeHidden();
		await expect(helmetBox).toBeChecked();
		await done.tap();
		await expect(headSlot.locator('.color-tile-dot')).toHaveCount(0);
		await expect(headDot).toHaveCount(0);

		async function start() {
			await more.tap();
			await edit.tap();
			await expect(trash).toBeDisabled();
			await expect(keep).toHaveCount(0);
			await expect(hatBox).not.toBeChecked();
		}
		await start();
		await done.tap();
		await expect(hat).toHaveAttribute('aria-pressed', 'true');
		await start();
		await helmetBox.tap();
		await expect(helmetBox).toBeChecked();
		await expect(keep).toHaveCount(0);
		await helmetBox.tap();
		await expect(trash).toBeDisabled();
		await helmetBox.tap();
		await done.tap();
		await expect(hat).toHaveAttribute('aria-pressed', 'true');
		await expect(helmet).toHaveAttribute('aria-pressed', 'false');
		await page.setViewportSize({ width: 844, height: 390 });
		await start();
		await hatBox.tap();
		await helmetBox.tap();
		await trash.tap();
		const confirm = page.getByRole('alertdialog', { name: 'Move 2 items to Trash?' });
		await expect(confirm).toContainText('Equipped items in the selection will be taken off.');
		await confirm.getByRole('button', { name: 'Move to Trash', exact: true }).tap();
		await expect(hatBox).toHaveCount(0);
		await expect(helmetBox).toHaveCount(0);
		await expect(trash).toBeDisabled();
		await done.tap();
		const notice = page.locator('.bu-toast').filter({ hasText: 'Moved 2 items to Trash' });
		await notice.getByRole('button', { name: 'Undo', exact: true }).tap();
		await expect(hat).toHaveAttribute('aria-pressed', 'true');
		await expect(helmet).toHaveAttribute('aria-pressed', 'false');

		await page.setViewportSize({ width: 1280, height: 800 });
		const back = section(page, 'Back');
		const offsetInList = (locator: typeof back) =>
			locator.evaluate(
				(node) =>
					node.getBoundingClientRect().top -
					node.closest('#wardrobe-list')!.getBoundingClientRect().top
			);
		await page.locator('[data-rail="back"]').tap();
		await expect.poll(async () => Math.abs(await offsetInList(back))).toBeLessThan(3);
		const cape = back.locator('[data-tile="cape_red"]');
		await back.getByRole('button', { name: 'More actions for Back', exact: true }).tap();
		const beforeEdit = await offsetInList(cape);
		await edit.tap();
		await expect
			.poll(async () => Math.abs((await offsetInList(cape)) - beforeEdit))
			.toBeLessThan(3);
		await done.tap();
		await expect
			.poll(async () => Math.abs((await offsetInList(cape)) - beforeEdit))
			.toBeLessThan(3);

		await page.setViewportSize({ width: 320, height: 568 });
		await cape.evaluate((node) => {
			const list = node.closest('#wardrobe-list')!;
			list.scrollTop += node.getBoundingClientRect().top - list.getBoundingClientRect().top - 94;
		});
		await back.getByRole('button', { name: 'More options for Red cape', exact: true }).tap();
		await edit.tap();
		await expect(cape).toBeInViewport();
		const viewportHeight = await page
			.locator('#wardrobe-list')
			.evaluate((list) => list.clientHeight);
		await expect
			.poll(async () => Math.abs((await offsetInList(cape)) - (viewportHeight - 44)))
			.toBeLessThan(3);
		const compactOffset = await offsetInList(cape);
		await done.tap();
		await expect
			.poll(async () => Math.abs((await offsetInList(cape)) - compactOffset))
			.toBeLessThan(3);

		await page.setViewportSize({ width: 1280, height: 800 });
		await page.locator('[data-rail="back"]').tap();
		await expect.poll(async () => Math.abs(await offsetInList(back))).toBeLessThan(3);
		await back.getByRole('button', { name: 'More options for Red cape', exact: true }).tap();
		await page.getByRole('menuitem', { name: 'Add to favorites', exact: true }).tap();
		await page.getByRole('button', { name: 'Favorites', exact: true }).tap();
		await page.locator('[data-rail-equipped]').tap();
		await page.getByRole('button', { name: 'More actions for Equipped', exact: true }).tap();
		await edit.tap();
		await editBar.getByRole('button', { name: 'Select all', exact: true }).tap();
		await expect(head).toHaveCount(0);
		await headSlot.tap();
		await expect(pickerHat).toBeChecked();
		await expect(pickerHelmet).toBeChecked();
		await pickerHat.tap();
		await expect(headSlot).toHaveAccessibleDescription('Head: Wizard hat. 1 selected');
		await pickerHat.press('Escape');
		await done.tap();
	});

	test('touch Edit keeps another tab’s outfit through Trash and Undo', async ({ page }, info) => {
		await editableCopy(page, devBaseURL(info));
		const head = section(page, 'Head');
		const helmet = head.getByRole('button', { name: /^Steel helmet/ });
		if ((await helmet.getAttribute('aria-pressed')) !== 'true') await helmet.tap();
		await expect(helmet).toHaveAttribute('aria-pressed', 'true');
		const newerBack = await page.evaluate(async () => {
			const studioPath = '/src/studio/state.svelte.ts';
			const dbPath = '/src/lib/store/db.ts';
			const { doc, flushSave } = await import(studioPath);
			const db = await import(dbPath);
			await flushSave();
			const back = doc.items.back === 'cape_red' ? null : 'cape_red';
			await db.update(
				'projects',
				doc.id,
				(rec: import('../../src/lib/store/project.ts').DressedRecord) => {
					const preset = rec.dress?.current ?? rec.manifest.presets[0];
					rec.dress = {
						current: {
							items: { ...preset.items, head: doc.items.head, back },
							variants: { ...preset.variants }
						}
					};
					return rec;
				}
			);
			return back;
		});
		await head.getByRole('button', { name: 'More actions for Head', exact: true }).tap();
		await page.getByRole('menuitem', { name: 'Select…', exact: true }).tap();
		await head.getByRole('checkbox', { name: /^Steel helmet/ }).tap();
		await page.getByRole('button', { name: 'Trash…', exact: true }).tap();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Move to Trash', exact: true })
			.tap();
		await expect(head.getByRole('checkbox', { name: /^Steel helmet/ })).toHaveCount(0);
		await page
			.getByRole('group', { name: 'Edit', exact: true })
			.getByRole('button', { name: 'Done', exact: true })
			.tap();
		const notice = page.locator('.bu-toast').filter({ hasText: 'Moved Steel helmet to Trash' });
		await notice.getByRole('button', { name: 'Undo', exact: true }).tap();
		await expect(helmet).toHaveAttribute('aria-pressed', 'true');
		const saved = await page.evaluate(async () => {
			const studioPath = '/src/studio/state.svelte.ts';
			const dbPath = '/src/lib/store/db.ts';
			const { doc, flushSave } = await import(studioPath);
			const db = await import(dbPath);
			await flushSave();
			return (await db.get('projects', doc.id)).dress.current.items;
		});
		expect(saved).toMatchObject({ head: 'helmet_steel', back: newerBack });
	});
});
test.describe('bulk Try on Edit on touch', () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

	test('touch Edit keeps two paid folders recoverable and restores a folder after its last looks are trashed', async ({
		page
	}, info) => {
		await editableCopy(page, devBaseURL(info), ['add-drafts']);
		const folders = ['Travel hats', 'Scout hats'];
		const receipts = await page.evaluate(async (names) => {
			const dbPath = '/src/lib/store/db.ts';
			const studioPath = '/src/studio/state.svelte.ts';
			const projectPath = '/src/lib/store/project.ts';
			const variationPath = '/src/lib/items/variations.ts';
			const pngPath = '/src/lib/image/pngraw.ts';
			const db = await import(dbPath);
			const { doc, addSlot, flushSave } = await import(studioPath);
			const { loadProject } = await import(projectPath);
			const { planItemVariants } = await import(variationPath);
			const { decodePngBytes, encodePngBytes } = await import(pngPath);
			addSlot({ label: 'Travel accessory' });
			await flushSave();
			// One standing facing lets the stored preview receipt supply a complete, free-to-keep look.
			await db.update('projects', doc.id, (rec: StoredProject) => {
				rec.manifest.rig.directions = [{ id: 'south' }];
				return rec;
			});
			const ctx = await loadProject(doc.id);
			const batches: NonNullable<StoredProject['itemVariations']> = {};
			const receipts: string[] = [];
			for (const [index, name] of names.entries()) {
				const input = {
					name,
					prompt: 'A red cap',
					slot: 'head',
					count: 6,
					model: 'automatic' as const
				};
				const { plan, request } = await planItemVariants(ctx, input, 733 + index);
				const body = request.body as InpaintV3;
				const decode = (image: InpaintV3['inpainting_image']) =>
					decodePngBytes(Uint8Array.from(atob(image.image.base64), (c) => c.charCodeAt(0)));
				const [sheet, mask]: [Img, Img] = await Promise.all([
					decode(body.inpainting_image),
					decode(body.mask_image)
				]);
				for (const [cell, color] of [
					[160, 68, 36, 255],
					[40, 47, 168, 255]
				].entries()) {
					for (let y = 12; y < 19; y++)
						for (let x = 20; x < 44; x++) {
							const pixel = (y * sheet.w + x + cell * 64) * 4;
							if (mask.data[pixel] === 255) sheet.data.set(color, pixel);
						}
				}
				const sha = await db.putBlob(await encodePngBytes(sheet));
				const id = `bulk-fixture-${index}`;
				const receiptId = `bulk-fixture-receipt-${index}`;
				const receipt = {
					id: receiptId,
					label: name,
					method: 'POST',
					endpoint: plan.endpoint,
					params: {},
					inputs: [],
					requestHash: plan.requestHash,
					state: 'done',
					attempts: 1,
					nextAt: 0,
					createdAt: Date.now(),
					gens: 10,
					usd: 0,
					jobs: [
						{ id: receiptId, status: 'completed', done: true, results: [{ label: 'image/0', sha }] }
					]
				};
				await db.put('jobs', receiptId, receipt);
				if (index === 0)
					await db.put('jobs', 'unreferenced-fixture', { ...receipt, id: 'unreferenced-fixture' });
				batches[id] = { id, input, plan, receiptId, finishes: {}, accepted: [] };
				receipts.push(receiptId);
			}
			await db.update('projects', doc.id, (rec: StoredProject) => ({
				...rec,
				itemVariations: batches
			}));
			return receipts;
		}, folders);

		await reloadStudio(page);
		const tryOn = page.getByRole('tab', { name: 'Try on', exact: true });
		await tryOn.tap();
		const more = page.getByRole('button', { name: 'More actions for Try on', exact: true });
		const edit = page.getByRole('menuitem', { name: 'Select…', exact: true });
		const done = page.getByRole('button', { name: 'Done', exact: true });
		const trash = page.getByRole('button', { name: 'Trash…', exact: true });
		const tile = (name: string) => page.getByRole('button', { name, exact: true });
		const checkbox = (name: string) => page.getByRole('checkbox', { name, exact: true });
		const confirm = async (title: string) => {
			await trash.tap();
			const alert = page.getByRole('alertdialog', { name: title, exact: true });
			await alert.getByRole('button', { name: 'Move to Trash', exact: true }).tap();
			await expect(alert).toHaveCount(0);
		};
		const undo = async (name: string) =>
			page
				.locator('.bu-toast')
				.filter({ hasText: `Moved ${name} to Trash` })
				.getByRole('button', { name: 'Undo', exact: true })
				.tap();

		const bar = page.getByRole('group', { name: 'Edit', exact: true });
		const equipped = page.getByRole('tab', { name: 'Equipped', exact: true });
		const head = section(page, 'Head');
		const hat = head.getByRole('checkbox', { name: /^Wizard hat/ });
		const stage = page.locator('.experience-stage .world-stage');
		await tile(folders[0]).tap();
		await expect(tile(folders[0])).toHaveAttribute('aria-expanded', 'true');
		await tile(folders[0]).tap();
		await expect(tile(folders[0])).toHaveAttribute('aria-expanded', 'false');
		await expect(stage).not.toHaveAttribute('data-gear-mark');
		await tile(folders[0]).tap();
		const look = tile('Travel hats 1');
		await look.tap();
		await expect(stage).toHaveAttribute('data-gear-mark', await lookTileId(look));
		// The backup reminder can cover the character's head on a phone.
		const reminder = page.locator('.cloud-reminder');
		if (await reminder.isVisible()) {
			await reminder.getByRole('button', { name: 'Remind me later' }).tap();
			await expect(reminder).toBeHidden();
		}
		await page.locator('[data-rail="head"]').tap();
		await expect(tile(folders[0])).toHaveAttribute('aria-expanded', 'false');
		await expect(look).not.toBeInViewport();
		await expect(stage).not.toHaveAttribute('data-gear-mark');
		const cap = (await tryOnPoint(page, [160, 68, 36, 255]))!;
		await page.touchscreen.tap(cap.x, cap.y);
		await expect(look).toBeFocused();
		await expect(look).toBeInViewport();
		await expect(stage).toHaveAttribute('data-gear-mark', await lookTileId(look));
		await expect(look).toHaveAttribute('aria-pressed', 'true');
		await more.tap();
		await edit.tap();
		await expect(stage).not.toHaveAttribute('data-gear-mark');
		await expect(trash).toBeDisabled();
		await expect(page.getByRole('checkbox', { name: folders[0], exact: true })).toHaveCount(0);
		await done.tap();
		await expect(more).toBeFocused();

		await equipped.tap();
		const equippedMore = page.getByRole('button', {
			name: 'More actions for Equipped',
			exact: true
		});
		await equippedMore.tap();
		await edit.tap();
		await tryOn.tap();
		await tile(folders[0]).tap();
		await checkbox('Travel hats 2').tap();
		await expect(checkbox('Travel hats 2').locator('[data-checked]')).toBeVisible();
		await expect(tile(folders[0]).locator('.color-tile-dot')).toBeVisible();
		await expect(tile(folders[0])).toHaveAccessibleDescription('2 looks 1 selected');
		await expect(tile(folders[1]).locator('.color-tile-dot')).toHaveCount(0);
		await confirm('Move 1 item to Trash?');
		await expect(checkbox('Travel hats 2')).toHaveCount(0);
		await expect(checkbox('Travel hats 1')).toBeVisible();
		await expect(tile(folders[0]).locator('.color-tile-dot')).toHaveCount(0);
		await undo('Travel hats 2');
		await expect(checkbox('Travel hats 2')).not.toBeChecked();

		await checkbox('Travel hats 1').tap();
		await page.locator('[data-rail="head"]').tap();
		await expect(head).toBeInViewport();
		await expect(bar).toBeInViewport();
		await equipped.tap();
		await hat.tap();
		await confirm('Move 2 items to Trash?');
		await expect(hat).toHaveCount(0);
		await tryOn.tap();
		await tile(folders[0]).tap();
		await expect(checkbox('Travel hats 1')).toHaveCount(0);
		await undo('2 items');
		await expect(hat).toHaveCount(1);
		await expect(checkbox('Travel hats 1')).not.toBeChecked();

		for (const name of folders) {
			const folder = tile(name);
			if ((await folder.getAttribute('aria-expanded')) !== 'true') await folder.tap();
			await checkbox(name + ' 1').tap();
			await checkbox(name + ' 2').tap();
		}
		await confirm('Move 4 items to Trash?');
		for (const name of folders) await expect(tile(name)).toHaveCount(0);
		await expect(trash).toBeDisabled();
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const queuePath = '/src/lib/pixellab/queue.ts';
					return (await import(queuePath)).queue.role;
				})
			)
			.not.toBe('follower');

		const kept = await page.evaluate(async (ids) => {
			const studioPath = '/src/studio/state.svelte.ts';
			const dbPath = '/src/lib/store/db.ts';
			const { cleanUp } = await import(studioPath);
			const db = await import(dbPath);
			const outcome = await cleanUp();
			return {
				dropped: outcome.jobs,
				kept: await Promise.all(ids.map(async (id) => !!(await db.get('jobs', id))))
			};
		}, receipts);
		expect(kept).toEqual({ dropped: 1, kept: [true, true] });
		await undo('4 items');
		for (const name of folders) await expect(tile(name)).toHaveAccessibleDescription('2 looks');

		// Select all reaches the closed folders and every eligible saved item.
		await bar.getByRole('button', { name: 'Select all', exact: true }).tap();
		await expect(hat).toBeChecked();
		for (const name of folders) await expect(tile(name).locator('.color-tile-dot')).toBeVisible();
		await tile(folders[0]).tap();
		await expect(checkbox('Travel hats 2')).toBeChecked();
		await trash.tap();
		const allConfirm = page.getByRole('alertdialog');
		await expect(allConfirm).toContainText(
			'Select all includes items hidden by filters and looks in closed folders.'
		);
		await allConfirm.getByRole('button', { name: 'Cancel', exact: true }).tap();
		await bar.getByRole('button', { name: 'Clear selection', exact: true }).tap();
		await expect(trash).toBeDisabled();
		for (const name of folders) await expect(tile(name).locator('.color-tile-dot')).toHaveCount(0);
		await checkbox('Travel hats 2').tap();
		await equipmentMode(page, 'Colors');
		await expect(bar).toHaveCount(0);
		await equipmentMode(page, 'Wardrobe');
		await expect(bar).toHaveCount(0);

		// Each visible or hidden category uses the same Edit entry point.
		const buttons = page.locator('.wardrobe [data-trail="wardrobe.slotMore"]');
		await expect(
			page.getByRole('button', { name: 'More actions for Travel accessory', exact: true })
		).toHaveCount(1);
		for (const button of await buttons.all()) {
			await button.tap();
			await edit.tap();
			await expect(bar).toContainText('0 selected');
			await done.tap();
		}
		await head.getByRole('button', { name: 'More actions for Head', exact: true }).tap();
		await edit.tap();
		const back = page.locator('[data-rail="back"]');
		await back.tap();
		await expect(section(page, 'Back')).toBeInViewport();
		await expect(head).not.toBeInViewport();
		await done.tap();
		await expect(back).toBeFocused();
		await expect(section(page, 'Back')).toBeInViewport();

		const notShown = page.getByRole('button', { name: 'More actions for Not shown', exact: true });
		const hiddenOffset = () =>
			page
				.locator('.not-shown')
				.evaluate(
					(node) =>
						node.getBoundingClientRect().top -
						node.closest('#wardrobe-list')!.getBoundingClientRect().top
				);
		await page.locator('[data-not-shown]').tap();
		await expect.poll(async () => Math.abs(await hiddenOffset())).toBeLessThan(3);
		await notShown.tap();
		const beforeEdit = await hiddenOffset();
		await edit.tap();
		await expect(bar).toContainText('0 selected');
		await expect.poll(async () => Math.abs((await hiddenOffset()) - beforeEdit)).toBeLessThan(3);
		await done.tap();
		await expect.poll(async () => Math.abs((await hiddenOffset()) - beforeEdit)).toBeLessThan(3);
		await expect(page.locator('[data-trail="wardrobe.notShown"]')).toHaveAttribute(
			'aria-expanded',
			'true'
		);
		const hidden = page.locator('.not-shown-list [data-show-slot]');
		expect(await hidden.count()).toBeGreaterThan(0);
		await hidden.first().scrollIntoViewIfNeeded();
		const first = (await hidden.first().boundingBox())!;
		const touch = await page.context().newCDPSession(page);
		await touch.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [{ x: first.x + first.width / 2, y: first.y + first.height / 2 }]
		});
		try {
			await expect(edit).toBeVisible();
		} finally {
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await touch.detach();
		}
		await edit.tap();
		await expect(bar).toContainText('0 selected');
		await done.tap();
		for (const button of await hidden.all()) {
			await button.click({ button: 'right' });
			await edit.tap();
			await expect(bar).toContainText('0 selected');
			await done.tap();
		}

		await tryOn.tap();
		const scout = tile(folders[1]);
		const travel = tile(folders[0]);
		if ((await scout.getAttribute('aria-expanded')) === 'true') await scout.tap();
		await page.getByRole('button', { name: 'More options for Scout hats', exact: true }).tap();
		await edit.tap();
		await expect(bar).toContainText('0 selected');
		await done.tap();
		await page.getByRole('button', { name: 'More options for Scout hats', exact: true }).tap();
		await page.getByRole('menuitem', { name: 'Keep all', exact: true }).press('Enter');
		await expect(scout).toHaveCount(0);
		await expect(travel).toBeFocused();
		await expect(head.getByRole('button', { name: /^Scout hats 1\b/ })).toHaveCount(1);
		await expect(head.getByRole('button', { name: /^Scout hats 2\b/ })).toHaveCount(1);

		if ((await travel.getAttribute('aria-expanded')) !== 'true') await travel.tap();
		await page.getByRole('button', { name: 'More options for Travel hats 1', exact: true }).tap();
		await edit.tap();
		await expect(bar).toContainText('0 selected');
		await checkbox('Travel hats 1').tap();
		await checkbox('Travel hats 2').tap();
		await page.setViewportSize({ width: 320, height: 568 });
		const keep = bar.getByRole('button', { name: 'Keep', exact: true });
		await expect(keep.getByText('Keep', { exact: true }).filter({ visible: true })).toBeVisible();
		await expect(bar).toHaveCSS('height', '52px');
		const row = await bar.evaluate((node) => {
			const { left, right } = node.getBoundingClientRect();
			return [...node.querySelectorAll('button')].map((button) => {
				const box = button.getBoundingClientRect();
				return {
					name: button.getAttribute('aria-label') ?? button.textContent?.trim(),
					fits: box.left >= left && box.right <= right && box.width >= 44 && box.height >= 44
				};
			});
		});
		expect(row).toEqual([
			{ name: 'Select all', fits: true },
			{ name: 'Keep', fits: true },
			{ name: 'Trash…', fits: true },
			{ name: 'Done', fits: true }
		]);
		const selectedDone = (await done.boundingBox())!;
		await keep.tap();
		await expect(travel).toHaveCount(0);
		await expect(bar).toContainText('0 selected');
		await expect(keep).toHaveCount(0);
		const settledDone = (await done.boundingBox())!;
		expect(settledDone.x + settledDone.width).toBe(selectedDone.x + selectedDone.width);
		await page.setViewportSize({ width: 390, height: 844 });
		await done.tap();
		await equipped.tap();
		await expect(head.getByRole('button', { name: /^Travel hats 1\b/ })).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		await expect(head.getByRole('button', { name: /^Travel hats 2\b/ })).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		await head.getByRole('button', { name: 'More options for Travel hats 1', exact: true }).tap();
		await edit.tap();
		await expect(bar).toContainText('0 selected');
		await done.tap();
	});
});
