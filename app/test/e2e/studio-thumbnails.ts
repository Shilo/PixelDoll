import { expect, test, type Page } from '@playwright/test';
import {
	enterStudio,
	equipmentGroup,
	equipmentMode,
	openStudio,
	selectPlaybackClip
} from './immersive-helpers.ts';
import { decodePngBytes } from '../../src/lib/image/pngraw.ts';
import type { CellKey, Project, Sha256 } from '../../src/lib/store/manifest.ts';

test('move and outfit thumbnails load only with their tab and preserve saved colors', async ({
	page
}, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		let draws = 0;
		const canvases = new WeakSet<HTMLCanvasElement>();
		const original = CanvasRenderingContext2D.prototype.drawImage;
		CanvasRenderingContext2D.prototype.drawImage = function (
			image: CanvasImageSource,
			...coords: number[]
		) {
			if (this.canvas instanceof HTMLCanvasElement) {
				if (this.canvas.closest('.move-thumb')) canvases.add(this.canvas);
				if (canvases.has(this.canvas)) draws++;
			}
			return Reflect.apply(original, this, [image, ...coords]);
		};
		Object.defineProperty(window, '__moveThumbnailDraws', { get: () => draws });
	});
	await page.goto(
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.character-row').first()).toBeVisible();
	const rowHeight = (selector: string) =>
		page
			.locator(selector)
			.first()
			.evaluate((element) => element.getBoundingClientRect().height);
	const characterHeight = await rowHeight('.character-row');
	expect(characterHeight).toBe(74);
	const expectFixedRow = async (selector: string, textSelector: string) => {
		const result = await page
			.locator(selector)
			.first()
			.evaluate((row, textSelector) => {
				const heightBefore = row.getBoundingClientRect().height;
				const labels = [...row.querySelectorAll<HTMLElement>(textSelector)];
				const originals = labels.map((label) => ({
					text: label.textContent,
					style: label.getAttribute('style')
				}));
				try {
					for (const label of labels) {
						label.textContent = 'A very long name with many words '.repeat(20);
						if (!row.classList.contains('character-row')) {
							label.style.fontSize = '24px';
							label.style.lineHeight = '1.25';
						}
					}
					return {
						unchangedHeight: row.getBoundingClientRect().height === heightBefore,
						truncated:
							labels.length > 0 &&
							labels.every((label) => {
								const style = getComputedStyle(label);
								return (
									style.whiteSpace === 'nowrap' &&
									style.textOverflow === 'ellipsis' &&
									label.scrollWidth > label.clientWidth
								);
							})
					};
				} finally {
					labels.forEach((label, index) => {
						label.textContent = originals[index].text;
						const style = originals[index].style;
						if (style === null) label.removeAttribute('style');
						else label.setAttribute('style', style);
					});
				}
			}, textSelector);
		expect(result).toEqual({ unchangedHeight: true, truncated: true });
	};
	const expectCharacterFacts = async () => {
		const row = page.locator('.character-row').first();
		await expect(row.locator('.character-fact')).toHaveCount(4);
		expect(
			await row.evaluate((element) => {
				const bounds = element.getBoundingClientRect();
				const name = element.querySelector('strong');
				if (!name || name.scrollHeight > name.clientHeight + 1) return false;
				return [...element.querySelectorAll('.character-sizes span, .character-fact')].every(
					(fact) => {
						const fragments = fact.getClientRects();
						return (
							fragments.length === 1 &&
							fragments[0].bottom <= bounds.bottom &&
							fragments[0].right <= bounds.right
						);
					}
				);
			})
		).toBe(true);
	};
	await expectFixedRow('.character-row', 'strong');
	await expectCharacterFacts();
	await page.screenshot({ path: info.outputPath('characters-desktop-dark.png') });
	await page.locator('.project-btn').click();
	await expect(page.locator('.menu:popover-open .character-entry > .row').first()).toBeVisible();
	expect(await rowHeight('.menu:popover-open .character-entry > .row')).toBe(characterHeight);
	await expectFixedRow('.menu:popover-open .character-entry > .row', '.row-name');
	await page.keyboard.press('Escape');
	await enterStudio(page);
	await selectPlaybackClip(page, 'walk');
	await expect(page.locator('.outfit-thumb')).toHaveCount(0);
	await expect(page.locator('.move-thumb')).toHaveCount(0);
	expect(await page.evaluate(() => Reflect.get(window, '__moveThumbnailDraws'))).toBe(0);
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			state = await import(statePath);
		state.ui.playing = false;
		state.savePreset('Thumbnail colors');
		const preset = state.store.project.manifest.presets.at(-1);
		const material = state.store.project.manifest.materials.find(
			(entry: any) => entry.id === 'cape_red_1'
		);
		if (!material || !Object.values(preset.items).includes(material.owner))
			throw new Error('The color regression must exercise equipped cape material');
		preset.variants = { ...preset.variants, cape_red_1: 'azure' };
		const base = state.store.project.manifest.presets.find(
			({ id }: { id: string }) => id === 'base-only'
		);
		state.applyPreset({ ...base, items: { ...base.items, back: 'cape_red' } });
		state.savePreset('Cape only');
	});
	await equipmentMode(page, 'Outfits');
	await expect(page.locator('.outfit-thumb canvas').first()).toBeVisible();
	expect(await rowHeight('.outfits .row')).toBe(characterHeight);
	await expectFixedRow('.outfits .row', '.move-text > *');
	const outfitLines = (name: string) =>
		page
			.locator('[data-trail="outfits.apply"]', { has: page.getByText(name, { exact: true }) })
			.locator('.move-text > *');
	await expect(outfitLines('Adventurer')).toHaveText([
		'Adventurer',
		'Leather vest · Red cape · Messy brown hair · Steel helmet · Steel longsword',
		'5 items · Default colors'
	]);
	await expect(outfitLines('Base only')).toHaveText(['Base only', 'No items', 'Default colors']);
	await expect(outfitLines('Cape only')).toHaveText([
		'Cape only',
		'Red cape',
		'1 item · Default colors'
	]);
	await expect(outfitLines('Thumbnail colors').last()).toHaveText('5 items · 1 color changed');
	await expect(page.locator('.move-thumb')).toHaveCount(0);
	expect(await page.evaluate(() => Reflect.get(window, '__moveThumbnailDraws'))).toBe(0);
	const pixels = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			state = await import(statePath);
		const presentationPath = '/src/studio/experience/presentation.ts',
			{ buildPresentation, portraitStill, renderPresentation } = await import(presentationPath);
		const dressPath = '/src/lib/dress/dress.ts',
			{ recolor } = await import(dressPath);
		const modelPath = '/src/studio/model.ts',
			{ crop } = await import(modelPath);
		return state.store.project.manifest.presets.map((preset: any, index: number) => {
			const assets = buildPresentation(recolor(state.store.project, preset.variants));
			const image = crop(renderPresentation(assets, preset.items, portraitStill(assets)).image);
			const source = buildPresentation(state.store.project);
			const sourceImage = crop(
				renderPresentation(source, preset.items, portraitStill(source)).image
			);
			const canvas = document.querySelectorAll<HTMLCanvasElement>('.outfit-thumb canvas')[index];
			const actual = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
			const bounds = canvas.getBoundingClientRect();
			return {
				matches:
					image.w === canvas.width &&
					image.h === canvas.height &&
					actual.every((value, offset) => value === image.data[offset]),
				painted: actual.some((value, offset) => offset % 4 === 3 && value > 0),
				fits:
					bounds.width === 56 &&
					bounds.height === 56 &&
					getComputedStyle(canvas).objectFit === 'contain',
				recolored:
					preset.name !== 'Thumbnail colors' ||
					image.data.some((value: number, offset: number) => value !== sourceImage.data[offset])
			};
		});
	});
	for (const image of pixels)
		expect(image).toEqual({ matches: true, painted: true, fits: true, recolored: true });
	await page.screenshot({ path: info.outputPath('outfits-desktop-dark.png') });
	const work = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			state = await import(statePath);
		let draws = 0;
		const original = CanvasRenderingContext2D.prototype.drawImage;
		CanvasRenderingContext2D.prototype.drawImage = function (
			image: CanvasImageSource,
			...coords: number[]
		) {
			if (this.canvas instanceof HTMLCanvasElement && this.canvas.closest('.outfit-thumb')) draws++;
			return Reflect.apply(original, this, [image, ...coords]);
		};
		try {
			for (let frame = 0; frame < 12; frame++) {
				state.ui.frame = frame % 8;
				await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
			}
			return draws;
		} finally {
			CanvasRenderingContext2D.prototype.drawImage = original;
		}
	});
	expect(work).toBe(0);
	const saved = page.locator('.outfits .row').filter({ hasText: 'Thumbnail colors' });
	await saved.click();
	await expect(saved).toHaveAttribute('aria-pressed', 'true');
	await equipmentMode(page, 'Moves');
	await expect(page.locator('.outfit-thumb')).toHaveCount(0);
	await expect(page.locator('.move-row').first()).toHaveAttribute('data-variant', 'tile');
	await expect(page.locator('.move-thumb canvas').first()).toBeVisible();
	await expect(page.locator('.move-thumb canvas').first()).toHaveCSS('object-fit', 'contain');
	expect(await rowHeight('.move-row')).toBe(characterHeight);
	await expectFixedRow('.move-row', '.move-text > *');
	expect(await page.evaluate(() => Reflect.get(window, '__moveThumbnailDraws'))).toBeGreaterThan(0);
	const moveUpdates = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			state = await import(statePath);
		const animation = state.store.project.manifest.rig.animations.find(
			(clip: { id: string }) => clip.id === 'walk'
		)!;
		const originalFrames = animation.frames;
		const originalItems = { ...state.doc.items };
		const originalVariants = { ...state.doc.variants };
		const canvas = document.querySelector<HTMLCanvasElement>('.move-thumb canvas')!;
		const originalDraw = CanvasRenderingContext2D.prototype.drawImage;
		const pixels = () =>
			canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
		const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		let draws = 0;
		try {
			animation.frames = Array.from({ length: 3 }, () => ({ ...originalFrames[0] }));
			state.doc.rev++;
			state.ui.frame = 0;
			await nextFrame();
			CanvasRenderingContext2D.prototype.drawImage = function (
				image: CanvasImageSource,
				...coords: number[]
			) {
				if (this.canvas === canvas) draws++;
				return Reflect.apply(originalDraw, this, [image, ...coords]);
			};
			state.doc.rev++;
			await nextFrame();
			const revisionDraws = draws;
			for (let frame = 1; frame <= 9; frame++) {
				state.ui.frame = frame;
				await nextFrame();
			}
			const repeatDraws = draws - revisionDraws;
			const equipped = pixels();
			state.doc.items.head = null;
			await nextFrame();
			const unequipped = pixels();
			state.doc.variants.cape_red_1 = '#00ff00';
			await nextFrame();
			const recolored = pixels();
			return {
				revisionDraws,
				repeatDraws,
				equipmentChanged: equipped.some((value, index) => value !== unequipped[index]),
				colorsChanged: unequipped.some((value, index) => value !== recolored[index])
			};
		} finally {
			CanvasRenderingContext2D.prototype.drawImage = originalDraw;
			animation.frames = originalFrames;
			state.doc.items = originalItems;
			state.doc.variants = originalVariants;
			state.doc.rev++;
		}
	});
	expect(moveUpdates).toEqual({
		revisionDraws: 1,
		repeatDraws: 0,
		equipmentChanged: true,
		colorsChanged: true
	});
	await page.screenshot({ path: info.outputPath('moves-desktop-dark.png') });
	for (const theme of ['light', 'dark']) {
		await page.evaluate(async (theme) => {
			const statePath = '/src/studio/state.svelte.ts',
				state = await import(statePath);
			state.ui.theme = theme;
			state.applyTheme();
		}, theme);
		await page.setViewportSize({ width: 390, height: 844 });
		expect(await rowHeight('.move-row')).toBe(characterHeight);
		await expectFixedRow('.move-row', '.move-text > *');
		await page.screenshot({ path: info.outputPath(`moves-phone-${theme}.png`) });
		await equipmentMode(page, 'Outfits');
		await expect(saved).toHaveAttribute('aria-pressed', 'true');
		expect(await rowHeight('.outfits .row')).toBe(characterHeight);
		await expectFixedRow('.outfits .row', '.move-text > *');
		await expect(page.locator('.move-thumb')).toHaveCount(0);
		const hiddenWork = await page.evaluate(async () => {
			const before = Reflect.get(window, '__moveThumbnailDraws');
			const statePath = '/src/studio/state.svelte.ts',
				state = await import(statePath);
			for (let frame = 0; frame < 12; frame++) {
				state.ui.frame = frame % 8;
				await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
			}
			return Reflect.get(window, '__moveThumbnailDraws') - before;
		});
		expect(hiddenWork).toBe(0);
		await page.screenshot({ path: info.outputPath(`outfits-phone-${theme}.png`) });
		await equipmentMode(page, 'Moves');
		await expect(page.locator('.move-thumb canvas').first()).toBeVisible();
		await page.locator('.project-btn').click();
		await page.getByRole('menuitem', { name: 'Character selection', exact: true }).click();
		await expect(page.locator('.character-row').first()).toBeVisible();
		expect(await rowHeight('.character-row')).toBeGreaterThanOrEqual(characterHeight);
		await expectFixedRow('.character-row', 'strong');
		await expectCharacterFacts();
		await page.screenshot({ path: info.outputPath(`characters-phone-${theme}.png`) });
		await enterStudio(page);
		await equipmentMode(page, 'Moves');
	}
});

async function thumbnailWorkDuringPlayback(page: Page) {
	return page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		const q = '/src/lib/pixellab/queue.ts',
			{ queue } = await import(q);
		const result = s.store.results.early_hair,
			layer = result.preview.manifest.items.find((i: { id: string }) => i.id === 'early_hair')
				.layers[0],
			cells = layer.cells;
		const image = result.thumbnail ?? result.preview.images.get('early-pixels'),
			data = image.data;
		let reads = 0,
			draws = 0,
			rawReads = 0;
		Object.defineProperty(layer, 'cells', {
			configurable: true,
			get() {
				reads++;
				return cells;
			}
		});
		Object.defineProperty(image, 'data', {
			configurable: true,
			get() {
				rawReads++;
				return data;
			}
		});
		const draw = CanvasRenderingContext2D.prototype.drawImage;
		CanvasRenderingContext2D.prototype.drawImage = function (
			image: CanvasImageSource,
			...coords: number[]
		) {
			if (this.canvas instanceof HTMLCanvasElement && this.canvas.closest('.tile-art')) draws++;
			return Reflect.apply(draw, this, [image, ...coords]);
		};
		try {
			for (let i = 0; i < 40; i++) {
				s.ui.frame = i % 8;
				s.gens[0].status = `Other views ${i}`;
				queue.recs.get('thumb-east').jobs[0].progress = i / 40;
				queue.emit();
				await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
			}
			return { reads, draws, rawReads };
		} finally {
			CanvasRenderingContext2D.prototype.drawImage = draw;
			Object.defineProperty(layer, 'cells', { configurable: true, writable: true, value: cells });
			Object.defineProperty(image, 'data', { configurable: true, writable: true, value: data });
		}
	});
}

test('draft item artwork appears before wearing, keeps running progress, and stops drawing during playback', async ({
	page,
	context
}, info) => {
	const requests: string[] = [],
		errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await context.route('https://*.pixellab.ai/**', (route) => {
		requests.push(route.request().method());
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
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath);
		const queuePath = '/src/lib/pixellab/queue.ts',
			{ queue } = await import(queuePath);
		await s.loadGens();
		queue.disconnect();
		s.ui.playing = false;
		s.ui.selected = '';
		const spec = {
			id: 'early_hair',
			name: 'Early hair',
			slot: 'hair',
			prompt: 'hair',
			key: 'green',
			anims: ['walk'],
			dirs: ['south', 'east']
		};
		s.gens.push({
			draft: {
				rigId: s.doc.id,
				spec,
				calls: [
					{ cells: ['walk/south/0'], recId: 'thumb-south', seed: 1, old: [], rerolls: 0 },
					{ cells: ['walk/east/0'], recId: 'thumb-east', seed: 1, old: [], rerolls: 0 }
				],
				log: []
			},
			input: { name: spec.name, slot: spec.slot, prompt: spec.prompt },
			phase: 'running',
			status: 'Adding the other views',
			requestText: s.REQUEST_TEXT
		});
		for (const [id, state] of [
			['thumb-south', 'done'],
			['thumb-east', 'running']
		])
			queue.recs.set(id, {
				id,
				state,
				label: id,
				jobs: [{ progress: 0, done: state === 'done', status: 'processing', results: [] }],
				createdAt: Date.now(),
				nextAt: 0,
				attempts: 1,
				gens: 0,
				usd: 0
			});
		queue.emit();
	});
	await equipmentGroup(page, 'Hair');
	const tile = page.locator('.equipment-scroll').getByRole('button', { name: /^Early hair, / });
	const progress = page.getByRole('progressbar', { name: 'Early hair progress', exact: true });
	await expect(tile).toHaveAttribute('aria-pressed', 'false');
	await expect(progress).toHaveAttribute('aria-valuenow', '50');
	await expect(tile.locator('canvas')).toHaveCount(0);
	await expect(tile).toContainText('50%');
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		const imPath = '/src/lib/image/png.ts',
			{ makeImg } = await import(imPath);
		const img = makeImg(64, 64);
		for (let y = 12; y < 18; y++)
			for (let x = 16; x < 46; x++) img.data.set([41, 83, 137, 255], (y * 64 + x) * 4);
		s.store.results = {
			...s.store.results,
			early_hair: { cells: [], qa: null, g1: new Map(), preview: null, thumbnail: img }
		};
	});
	await expect(tile.locator('canvas')).toBeVisible();
	const expectArtworkInsideRing = async () => {
		const bounds = await tile.evaluate((element) => {
			const art = element.querySelector('.generation-artwork')!.getBoundingClientRect(),
				content = element
					.querySelector('.generation-artwork canvas, .generation-artwork svg')!
					.getBoundingClientRect(),
				ring = element.querySelector('.generation-ring')!.getBoundingClientRect(),
				percent = element.querySelector('.generation-percent')!.getBoundingClientRect(),
				time = element.querySelector('.generation-time')!.getBoundingClientRect();
			return {
				contentLeft: content.left,
				contentRight: content.right,
				contentTop: content.top,
				contentBottom: content.bottom,
				artLeft: art.left,
				artRight: art.right,
				artWidth: art.width,
				artHeight: art.height,
				centerX: art.x + art.width / 2,
				centerY: art.y + art.height / 2,
				ringX: ring.x + ring.width / 2,
				ringY: ring.y + ring.height / 2,
				percentBottom: percent.bottom,
				artTop: art.top,
				artBottom: art.bottom,
				timeTop: time.top
			};
		});
		expect(Math.hypot(bounds.artWidth, bounds.artHeight)).toBeLessThan(18);
		expect(bounds.centerX).toBe(bounds.ringX);
		expect(bounds.centerY).toBe(bounds.ringY);
		expect(bounds.percentBottom).toBeLessThan(bounds.artTop);
		expect(bounds.artBottom).toBeLessThan(bounds.timeTop);
		expect(bounds.contentLeft).toBeGreaterThanOrEqual(bounds.artLeft);
		expect(bounds.contentRight).toBeLessThanOrEqual(bounds.artRight);
		expect(bounds.contentTop).toBeGreaterThanOrEqual(bounds.artTop);
		expect(bounds.contentBottom).toBeLessThanOrEqual(bounds.artBottom);
	};
	await expectArtworkInsideRing();
	await expect(progress).toHaveAttribute('aria-valuenow', '50');
	await expect(tile).toHaveAttribute('aria-pressed', 'false');
	expect(
		await tile.locator('canvas').evaluate((c: HTMLCanvasElement) => [c.width, c.height])
	).toEqual([30, 6]);
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p),
			img = s.store.results.early_hair.thumbnail;
		// A target preview can exist while its landed view is empty or occluded. Keep the usable standing artwork.
		const layer = {
			id: 'main',
			role: 'fg',
			z: 1,
			cells: { walk: { south: [null], east: [null] } }
		};
		const item = {
			...s.store.project.manifest.items.find((i: { slot: string }) => i.slot === 'head'),
			id: 'early_hair',
			name: 'Early hair',
			slot: 'hair',
			layers: [layer],
			coverage: ['walk/south/0'],
			pending: ['walk/east/0']
		};
		const preview = {
			manifest: { ...s.store.project.manifest, items: [...s.store.project.manifest.items, item] },
			images: new Map([...s.store.project.images, ['early-pixels', img]])
		};
		s.store.results = {
			...s.store.results,
			early_hair: { cells: [], qa: null, g1: new Map(), preview, thumbnail: img }
		};
	});
	await expect(tile.locator('canvas')).toBeVisible();
	await expect(progress).toHaveAttribute('aria-valuenow', '50');
	await expect(tile).toHaveAttribute('aria-pressed', 'false');
	expect(
		await tile.locator('canvas').evaluate((c: HTMLCanvasElement) => [c.width, c.height])
	).toEqual([30, 6]);
	expect(await thumbnailWorkDuringPlayback(page)).toEqual({ reads: 0, draws: 0, rawReads: 0 });
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		const result = s.store.results.early_hair;
		result.preview.manifest.items.find(
			(i: { id: string }) => i.id === 'early_hair'
		).layers[0].cells.walk.south = ['early-pixels'];
		s.store.results = { ...s.store.results, early_hair: { ...result, thumbnail: undefined } };
	});
	await expect(tile.locator('canvas')).toBeVisible();
	await expectArtworkInsideRing();
	expect(
		await tile.locator('canvas').evaluate((c: HTMLCanvasElement) => [c.width, c.height])
	).toEqual([30, 6]);
	expect(await thumbnailWorkDuringPlayback(page)).toEqual({ reads: 0, draws: 0, rawReads: 0 });
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path),
			result = state.store.results.early_hair;
		result.preview.manifest.items.find(
			(item: { id: string }) => item.id === 'early_hair'
		).layers[0].cells.walk.south = [null];
		state.store.results = {
			...state.store.results,
			early_hair: { ...result, preview: { ...result.preview } }
		};
	});
	await expect(tile.locator('.generation-artwork svg')).toBeVisible();
	await expectArtworkInsideRing();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			state = await import(path),
			result = state.store.results.early_hair;
		result.preview.manifest.items.find(
			(item: { id: string }) => item.id === 'early_hair'
		).layers[0].cells.walk.south = ['early-pixels'];
		state.store.results = {
			...state.store.results,
			early_hair: { ...result, preview: { ...result.preview } }
		};
	});
	for (const phase of ['review', 'failed']) {
		await page.evaluate(async (phase) => {
			const p = '/src/studio/state.svelte.ts',
				s = await import(p);
			s.gens[0].phase = phase;
		}, phase);
		await expect(progress).toHaveCount(0);
		await expect(tile.locator('canvas')).toBeVisible();
	}
	await page.evaluate(async () => {
		const p = '/src/studio/state.svelte.ts',
			s = await import(p);
		s.store.results = {};
	});
	await expect(tile.locator('canvas')).toHaveCount(0);
	await expect(tile.locator('.tile-art svg')).toBeVisible();
	await expect(tile.locator('.bu-ring')).toHaveCount(0);
	expect(requests).toEqual([]);
	expect(errors).toEqual([]);
});

test.describe('responsive item thumbnail fitting', () => {
	test.use({ deviceScaleFactor: 1.25 });
	test('padded, opaque, wide, tall and tiny items fit their art boxes in both themes without clipping', async ({
		page
	}, info) => {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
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
		const notice = page.getByRole('button', { name: 'Dismiss notification', exact: true });
		if (await notice.count()) await notice.first().click();
		await expect(page.locator('.equipment-scroll .tile-art canvas').first()).toBeVisible();
		await page.screenshot({ path: info.outputPath('saved-item-thumbnails.png') });
		const shapes = await page.evaluate(async () => {
			const p = '/src/studio/state.svelte.ts',
				s = await import(p),
				imagePath = '/src/lib/image/png.ts',
				{ makeImg } = await import(imagePath);
			s.ui.playing = false;
			const project: Project = s.store.project;
			const { rig } = project.manifest;
			const base = project.manifest.items.find((item) => item.slot === 'head')!;
			const directions = rig.directions.filter((direction) => !direction.mirrorOf);
			const shapes = [
				{ id: 'wide', w: 160, h: 4, x: 0, y: 0, artW: 160, artH: 4 },
				{ id: 'tall', w: 3, h: 144, x: 0, y: 0, artW: 3, artH: 144 },
				{ id: 'padded', w: 96, h: 96, x: 16, y: 20, artW: 60, artH: 8 },
				{ id: 'opaque', w: 96, h: 96, x: 0, y: 0, artW: 96, artH: 96 },
				{ id: 'tiny', w: 64, h: 64, x: 63, y: 63, artW: 1, artH: 1 },
				{ id: 'transparent', w: 16, h: 16, x: 0, y: 0, artW: 0, artH: 0 }
			];
			const items = shapes.map((shape) => {
				const img = makeImg(shape.w, shape.h);
				for (let y = shape.y; y < shape.y + shape.artH; y++)
					for (let x = shape.x; x < shape.x + shape.artW; x++)
						img.data.set([27, 169, 211, 255], (y * shape.w + x) * 4);
				const hash: Sha256 = `sha256:thumbnail-${shape.id}`;
				project.images.set(hash, img);
				// Keep the artwork visible on every move so missing-frame styling cannot affect the pixel checks.
				const coverage: CellKey[] = [];
				const cells = Object.fromEntries(
					rig.animations.map((clip) => [
						clip.id,
						Object.fromEntries(
							directions.map(({ id }) => [
								id,
								Array.from({ length: clip.cells }, (_, cell) => {
									coverage.push(`${clip.id}/${id}/${cell}`);
									return hash;
								})
							])
						)
					])
				);
				return {
					...structuredClone(base),
					id: 'thumbnail-' + shape.id,
					name: 'Thumbnail ' + shape.id,
					coverage,
					layers: [
						{
							id: 'main',
							role: 'fg',
							z: 1,
							cell: { w: shape.w, h: shape.h },
							cells
						}
					]
				};
			});
			s.store.project = {
				...project,
				manifest: { ...project.manifest, items: [...project.manifest.items, ...items] }
			};
			return shapes;
		});
		await equipmentGroup(page, 'Head');
		const evidence: unknown[] = [];
		for (const theme of ['dark', 'light']) {
			await page.evaluate(async (theme) => {
				const p = '/src/studio/state.svelte.ts',
					s = await import(p);
				if (s.ui.theme !== theme) s.toggleTheme();
			}, theme);
			for (const [width, height] of [
				[1440, 900],
				[1920, 1080],
				[768, 1024],
				[390, 844],
				[844, 390],
				[320, 568]
			]) {
				await page.setViewportSize({ width, height });
				for (const shape of shapes) {
					const tile = page
						.locator('.equipment-scroll')
						.getByRole('button', { name: 'Thumbnail ' + shape.id, exact: true });
					if (!shape.artW) {
						await expect(tile.locator('canvas')).toHaveCount(0);
						await expect(tile.locator('.tile-art svg')).toBeAttached();
						continue;
					}
					// The backing stays tightly cropped at native size. CSS fills the limiting axis without stretching.
					await expect
						.poll(() =>
							tile.evaluate((el) => {
								const art = el.querySelector<HTMLElement>('.tile-art')!,
									canvas = art.querySelector<HTMLCanvasElement>('canvas')!;
								if (!canvas) return null;
								const box = art.getBoundingClientRect(),
									c = canvas.getBoundingClientRect(),
									button = el.getBoundingClientRect(),
									style = getComputedStyle(canvas);
								const fit = Math.min(c.width / canvas.width, c.height / canvas.height);
								return {
									backing: [canvas.width, canvas.height],
									contain: style.objectFit,
									nearest: ['pixelated', 'crisp-edges'].includes(style.imageRendering),
									canvasFits: c.width <= box.width + 1 && c.height <= box.height + 1,
									artFits: box.width <= button.width && box.height <= button.height,
									scaled:
										Math.min(
											Math.abs(canvas.width * fit - box.width),
											Math.abs(canvas.height * fit - box.height)
										) < 1,
									opaqueEdges: [
										0,
										canvas.width - 1,
										(canvas.height - 1) * canvas.width,
										canvas.height * canvas.width - 1
									].every(
										(i) =>
											canvas
												.getContext('2d')!
												.getImageData(i % canvas.width, Math.floor(i / canvas.width), 1, 1)
												.data[3] === 255
									)
								};
							})
						)
						.toEqual({
							backing: [shape.artW, shape.artH],
							contain: 'contain',
							nearest: true,
							canvasFits: true,
							artFits: true,
							scaled: true,
							opaqueEdges: true
						});
					if (theme === 'dark' && width === 1440 && ['wide', 'tall', 'tiny'].includes(shape.id)) {
						// Inspect the painted CSS result, not just the canvas box, which also includes letterboxing.
						await tile.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
						const displayed = await tile.locator('canvas').evaluate((el) => {
							const r = el.getBoundingClientRect();
							return { w: r.width, h: r.height, dpr: devicePixelRatio };
						});
						const screenshot = await decodePngBytes(
							new Uint8Array(
								await tile
									.locator('.tile-art')
									.screenshot({ path: info.outputPath(`painted-${shape.id}.png`) })
							)
						);
						let x0 = screenshot.w,
							y0 = screenshot.h,
							x1 = -1,
							y1 = -1;
						for (let y = 0; y < screenshot.h; y++)
							for (let x = 0; x < screenshot.w; x++) {
								const i = (y * screenshot.w + x) * 4;
								// Art shrunk below 2 CSS px (the 3 px wide tall line) blends with the tile, so match its tint.
								if (screenshot.data[i + 2] - screenshot.data[i] > 60) {
									x0 = Math.min(x0, x);
									y0 = Math.min(y0, y);
									x1 = Math.max(x1, x);
									y1 = Math.max(y1, y);
								}
							}
						expect(x1, `${shape.id} has painted pixels`).toBeGreaterThanOrEqual(x0);
						// Fractional-DPR screenshots round their clip outward; use the actual CSS image box for the expected scale.
						const scale =
							Math.min(displayed.w / shape.artW, displayed.h / shape.artH) * displayed.dpr;
						expect(
							Math.abs(x1 - x0 + 1 - shape.artW * scale),
							`${shape.id} painted width`
						).toBeLessThanOrEqual(2);
						expect(
							Math.abs(y1 - y0 + 1 - shape.artH * scale),
							`${shape.id} painted height`
						).toBeLessThanOrEqual(2);
					}
				}
				evidence.push({ theme, width, height });
				if ((width === 1440 || width === 390) && theme === 'dark') {
					await page
						.locator('.equipment-scroll')
						.getByRole('button', { name: 'Thumbnail padded', exact: true })
						.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
					await page.screenshot({ path: info.outputPath(`thumbnails-${width}.png`) });
				}
			}
		}
		await info.attach('thumbnail-layout-matrix', {
			body: JSON.stringify(evidence),
			contentType: 'application/json'
		});
		expect(errors).toEqual([]);
	});
});
