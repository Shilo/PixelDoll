import { EventEmitter } from 'node:events';
import { afterEach, expect, test, vi } from 'vitest';
import { phaserFiles, PAPERDOLL_JS } from '../../src/lib/export/phaser.ts';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';

// Execute the actual generated module; no copied runtime logic in this harness.
const runtime = () =>
	new Function(
		PAPERDOLL_JS.replace(/^export /gm, '') +
			'\nreturn { loadPaperdoll, Paperdoll, paletteMap, texKey, animKey };'
	)() as Record<string, any>;
const fixture = () =>
	({
		name: 'Same name',
		app: 'test',
		format: CURRENT_FORMAT,
		rig: {
			baseItem: 'base',
			cell: { w: 64, h: 64 },
			pivot: { x: 32, y: 60 },
			directions: [{ id: 'south' }, { id: 'east' }],
			animations: [
				{
					id: 'walk',
					cells: 2,
					directions: ['south'],
					loop: true,
					frames: [
						{ cell: 1, ms: 80 },
						{ cell: 0, ms: 180 },
						{ cell: 1, ms: 100 }
					]
				}
			]
		},
		materials: [
			{
				id: 'skin',
				owner: 'base',
				ramp: ['#646464'],
				defaultVariant: 'blue',
				variants: { blue: ['#0000ff'], red: ['#ff0000'] }
			},
			{
				id: 'hair',
				owner: 'hair',
				ramp: ['#646464'],
				linkTo: 'skin',
				variants: { blue: ['#00ffff'], red: ['#ff00ff'] }
			}
		],
		slots: [
			{ id: 'body', z: 10 },
			{ id: 'hair', z: 20 },
			{ id: 'head', z: 20, clips: ['hair'] }
		],
		items: [
			{
				id: 'base',
				slot: 'body',
				materials: ['skin'],
				layers: [
					{
						id: 'main',
						role: 'fg',
						z: 10,
						sheets: { walk: 'layers/body.png' },
						sourceSheets: { walk: 'sources/body.png' }
					}
				]
			},
			{
				id: 'hair',
				slot: 'hair',
				materials: ['hair'],
				layers: [{ id: 'main', role: 'fg', z: 20, sheets: { walk: 'layers/hair.png' } }]
			},
			{
				id: 'hat',
				slot: 'head',
				materials: [],
				layers: [
					{
						id: 'main',
						role: 'fg',
						z: 20,
						sheets: { walk: 'layers/hat.png' },
						cell: { w: 96, h: 96 },
						pivot: { x: 48, y: 76 }
					}
				]
			},
			{
				id: 'hair~hat',
				variantOf: 'hair',
				under: 'hat',
				slot: 'hair',
				materials: ['hair'],
				layers: [{ id: 'main', role: 'fg', z: 20, sheets: { walk: 'layers/tucked.png' } }]
			}
		],
		presets: [
			{ id: 'one', items: { hair: 'hair', head: 'hat' }, variants: {} },
			{ id: 'two', items: { hair: 'hair', head: null }, variants: { skin: 'red' } }
		]
	}) as unknown as Manifest;

function sceneHarness(sourcePixels = [100, 100, 100, 255]) {
	const textures = new Map<string, any>(),
		animations = new Map<string, any>();
	const load = Object.assign(new EventEmitter(), {
		queued: [] as any[],
		fail: false,
		atlas(key: string, url: string, data: any) {
			this.queued.push({ key, url, data });
		},
		isLoading: () => false,
		start(this: any) {
			this.queued.forEach((e: any, i: number) => {
				if (this.fail && i === 1) this.emit('loaderror', { key: e.key, src: e.url });
				else
					textures.set(e.key, {
						atlas: e.data,
						getSourceImage: () => ({ width: 1, height: 1, pixels: sourcePixels })
					});
			});
			this.emit('complete');
		}
	});
	const scene = {
		events: new EventEmitter(),
		load,
		textures: {
			exists: (key: string) => textures.has(key),
			get: (key: string) => textures.get(key),
			remove: (key: string) => textures.delete(key),
			addCanvas: (key: string, canvas: any) => {
				const texture = { canvas };
				textures.set(key, texture);
				return texture;
			},
			addAtlasJSONHash: (_key: string, texture: any, atlas: any) => {
				texture.atlas = atlas;
			}
		},
		anims: {
			exists: (key: string) => animations.has(key),
			create: (config: any) => animations.set(config.key, config),
			// Phaser's Animation exposes 1-based AnimationFrame objects for each playlist entry.
			get: (key: string) => ({
				key,
				frames: animations
					.get(key)
					.frames.map((f: any, i: number) => ({ textureFrame: f.frame, index: i + 1 }))
			})
		},
		add: {
			container: () => ({
				list: [] as any[],
				add(node: any) {
					this.list.push(node);
				},
				sort(_field: string, compare: any) {
					this.list.sort(compare);
				},
				destroy: vi.fn()
			}),
			sprite: () =>
				Object.assign(new EventEmitter(), {
					visible: true,
					depth: 0,
					key: '',
					frame: '',
					anims: {
						currentFrame: null as any,
						currentAnim: null as any,
						isPlaying: false,
						setCurrentFrame(frame: any) {
							this.currentFrame = frame;
						}
					},
					setOrigin() {
						return this;
					},
					setPosition(x: number, y: number) {
						Object.assign(this, { x, y });
						return this;
					},
					setName() {
						return this;
					},
					setVisible(visible: boolean) {
						this.visible = visible;
						return this;
					},
					flipX: false,
					setFlipX(flipX: boolean) {
						this.flipX = flipX;
						return this;
					},
					setTexture(key: string, frame: string) {
						this.key = key;
						this.frame = frame;
						return this;
					},
					play(this: any, key: string, ignoreIfPlaying = false) {
						if (ignoreIfPlaying && this.anims.isPlaying && this.anims.currentAnim?.key === key)
							return this;
						this.anims.currentAnim = { key };
						this.anims.isPlaying = true;
						this.anims.currentFrame = { textureFrame: animations.get(key).frames[0].frame };
						this.emit('animationstart');
						return this;
					}
				})
		}
	};
	return { scene, textures, animations };
}

function browserHarness(m: Manifest, pixels = [100, 100, 100, 255]) {
	let png: ReturnType<typeof encodePngBytes> | undefined;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			if (url.endsWith('/manifest.json')) return { ok: true, json: async () => structuredClone(m) };
			if (!url.endsWith('.png')) return { ok: false, status: 404 };
			return {
				ok: true,
				arrayBuffer: async () =>
					(await (png ??= encodePngBytes({ w: 1, h: 1, data: new Uint8ClampedArray(pixels) })))
						.buffer
			};
		})
	);
	vi.stubGlobal('document', {
		baseURI: 'https://game.test/',
		createElement: () => {
			const canvas = {
				width: 0,
				height: 0,
				pixels: new Uint8ClampedArray(),
				getContext: () => ctx
			};
			const ctx = {
				createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
				drawImage: (source: any) => {
					canvas.pixels = new Uint8ClampedArray(source.pixels);
				},
				getImageData: () => ({ data: canvas.pixels }),
				putImageData: (image: any) => {
					canvas.pixels = image.data;
				}
			};
			return canvas;
		}
	});
}
afterEach(() => vi.unstubAllGlobals());

test('Phaser repeated play preserves active progress, supports explicit restart and replays completed clips', async () => {
	const m = fixture(),
		api = runtime(),
		h = sceneHarness();
	(m as any).export = {
		...(m as any).export,
		roles: { walk: [{ clip: 'walk', directions: ['south'] }] }
	};
	browserHarness(m);
	const loaded = await api.loadPaperdoll(h.scene, '/hero/');
	const doll = new api.Paperdoll(h.scene, 0, 0, loaded);
	expect(doll.playRole('walk', 'south')).toEqual({
		clip: 'walk',
		direction: 'south',
		intended: 'south'
	});
	doll.body.anims.currentFrame = { textureFrame: 'walk_south_0' };
	expect(doll.playRole('walk', 'south').clip).toBe('walk');
	expect(doll.body.anims.currentFrame.textureFrame).toBe('walk_south_0');
	expect(doll.resolveRole('jump', 'south')).toBeNull();
	// Walk only faces south; heading south-east or even north (the character has no north view) walks south.
	expect(doll.resolveRole('walk', 'south-east')).toMatchObject({ direction: 'south' });
	expect(doll.resolveRole('walk', 'north')).toMatchObject({ clip: 'walk', direction: 'south' });
	expect(() => doll.playRole('walk', 'up')).toThrow('no clip for role/direction walk/up');
	expect(() => doll.playRole('jump', 'south')).toThrow('no clip');
	expect([doll.anim, doll.dir, doll.body.anims.currentFrame.textureFrame]).toEqual([
		'walk',
		'south',
		'walk_south_0'
	]);
	doll.play('walk', 'south');
	expect(doll.body.anims.currentFrame.textureFrame).toBe('walk_south_0');
	expect(doll.playRole('walk', 'south', true).clip).toBe('walk');
	expect(doll.body.anims.currentFrame.textureFrame).toBe('walk_south_1');
	doll.body.anims.currentFrame = { textureFrame: 'walk_south_0' };
	doll.body.anims.isPlaying = false;
	doll.play('walk', 'south');
	expect(doll.body.anims.currentFrame.textureFrame).toBe('walk_south_1');
	expect(doll.body.anims.isPlaying).toBe(true);
});

test('Phaser setDirection keeps the active playlist entry and clock without replaying the clip', async () => {
	const m = fixture();
	m.rig.animations[0].directions = ['south', 'east'];
	const api = runtime(),
		h = sceneHarness();
	browserHarness(m);
	const loaded = await api.loadPaperdoll(h.scene, '/hero/');
	const doll = new api.Paperdoll(h.scene, 0, 0, loaded);
	expect(() => doll.setDirection('south')).toThrow('no active move');
	doll.play('walk', 'south');
	const starts = vi.fn();
	doll.body.on('animationstart', starts);
	// The third entry repeats the first entry's cell, so only its index identifies the playlist position.
	const south = h.scene.anims.get(api.animKey(loaded, 'walk', 'south'));
	Object.assign(doll.body.anims, {
		currentFrame: south.frames[2],
		accumulator: 290,
		repeatCounter: 7
	});
	doll.setDirection('east');
	const anims = doll.body.anims;
	expect([doll.anim, doll.dir, anims.currentAnim.key]).toEqual([
		'walk',
		'east',
		api.animKey(loaded, 'walk', 'east')
	]);
	expect([anims.currentFrame.index, anims.currentFrame.textureFrame]).toEqual([3, 'walk_east_1']);
	expect([anims.accumulator, anims.repeatCounter, anims.isPlaying]).toEqual([290, 7, true]);
	expect(starts).not.toHaveBeenCalled();
	for (const n of doll.nodes.filter((n: any) => n.visible)) expect(n.frame).toBe('walk_east_1');
	doll.setDirection('east');
	expect(anims.currentFrame.index).toBe(3);
	anims.isPlaying = false;
	expect(() => doll.setDirection('north')).toThrow('unavailable move/direction walk/north');
	expect([doll.dir, anims.currentFrame.index, anims.isPlaying]).toEqual(['east', 3, false]);
	doll.setDirection('south');
	expect([anims.currentFrame.textureFrame, anims.isPlaying]).toEqual(['walk_south_1', false]);
});

test('Phaser selects and synchronizes the complete body-cut combination independently of equipment insertion order', async () => {
	const m = fixture(),
		source = m.items[0],
		{ Paperdoll, loadPaperdoll, texKey } = runtime(),
		harness = sceneHarness();
	m.rig.baseHash = `sha256:${'0'.repeat(64)}`;
	for (const item of m.items) {
		item.baseHash = m.rig.baseHash;
		item.materials = [];
	}
	m.items[2].baseCut = { walk: { south: [[0], [1]] } };
	m.slots.push({ id: 'back', z: 5, class: 'worn' });
	m.items.push(
		{ ...m.items[2], id: 'cape', slot: 'back' },
		{ ...source, id: 'base~hat', variantOf: 'base', under: 'hat' },
		{ ...source, id: 'base~cape', variantOf: 'base', under: 'cape' },
		{ ...source, id: 'base~cape~hat', variantOf: 'base', underAll: ['cape', 'hat'] }
	);
	browserHarness(m);
	const loaded = await loadPaperdoll(harness.scene, '/hero/'),
		doll = new Paperdoll(harness.scene, 0, 0, loaded);
	doll.play('walk', 'south');
	for (const equipped of [
		{ body: 'base', head: 'hat', back: 'cape' },
		{ back: 'cape', body: 'base', head: 'hat' }
	]) {
		expect(Paperdoll.prototype.shown.call({ m, equipped }, 'body')).toBe('base~cape~hat');
		doll.applyPreset({ items: equipped, variants: {} });
		expect(doll.body.key).toBe(texKey(loaded, 'base~cape~hat', 'main', 'walk'));
	}
	expect(
		Paperdoll.prototype.shown.call({ m, equipped: { body: 'base', head: 'hat' } }, 'body')
	).toBe('base~hat');
	expect(Paperdoll.prototype.shown.call({ m, equipped: { body: 'base' } }, 'body')).toBe('base');
	doll.equip('back', null);
	expect(doll.body.key).toBe(texKey(loaded, 'base~hat', 'main', 'walk'));
	doll.equip('head', null);
	expect(doll.body.key).toBe(texKey(loaded, 'base', 'main', 'walk'));
	m.items.find((item) => item.id === 'cape')!.baseHash = `sha256:${'1'.repeat(64)}`;
	expect(
		Paperdoll.prototype.shown.call(
			{ m, equipped: { body: 'base', head: 'hat', back: 'cape' } },
			'body'
		)
	).toBe('base~hat');
});

test('Phaser quick start selects the first playable move and its supported direction', () => {
	const m = fixture();
	m.rig.animations.unshift({ ...m.rig.animations[0], id: 'empty', directions: [] });
	const readme = phaserFiles(m).find((f) => f.name === 'phaser/README.txt')!;
	expect(readme.data).toContain('doll.play("walk", "south")');
});

test('Phaser ZIPs embed the runtime and linked characters carry only the Phaser guide', () => {
	const m = fixture();
	m.items[0].layers[0].actionSheets = { lower: { walk: 'layers/base/walk.lower.png' } };
	expect(phaserFiles(m).map((file) => file.name)).toEqual([
		'phaser/PaperdollContainer.js',
		'phaser/types.d.ts',
		'phaser/README.txt'
	]);
	expect(phaserFiles(m, true).map((file) => file.name)).toEqual(['phaser/README.txt']);
});

test.each([
	{
		layout: 'custom',
		layerSheet: (item: string) => `custom/${item}/walk.png`,
		source: 'custom-palettes/base/walk.png',
		upper: 'custom-actions/base/walk.png'
	},
	{
		layout: 'current',
		layerSheet: (item: string) => `layers/${item}/walk.png`,
		source: 'layers/base/walk.source.png',
		upper: 'layers/base/walk.upper.png'
	}
])(
	'Phaser plays $layout sheet grids without downloading atlas JSON',
	async ({ layerSheet, source, upper }) => {
		const m = fixture(),
			api = runtime(),
			h = sceneHarness();
		for (const item of m.items) item.layers[0].sheets = { walk: layerSheet(item.id) };
		const body = m.items[0].layers[0];
		body.sourceSheets = { walk: source };
		body.actionSheets = { lower: { walk: source }, upper: { walk: upper } };
		browserHarness(m);
		const loaded = await api.loadPaperdoll(h.scene, '/hero/');
		const doll = new api.Paperdoll(h.scene, 0, 0, loaded);
		doll.play('walk', 'south');
		expect(doll.body.frame).toBe('walk_south_1');
		const url = (path: string) => `https://game.test/hero/${path}`;
		expect(vi.mocked(fetch).mock.calls.map(([path]) => path)).toEqual([
			url('manifest.json'),
			url(source),
			url(upper),
			url(m.items[1].layers[0].sheets!.walk),
			url(m.items[3].layers[0].sheets!.walk)
		]);
		for (const [clip, sheet] of [
			['walk', source],
			['lower:walk', source],
			['upper:walk', upper]
		]) {
			const key = api.texKey(loaded, 'base', 'main', clip);
			expect(h.scene.load.queued.find((entry) => entry.key === key)?.url).toBe(url(sheet));
			const { atlas } = h.textures.get(key);
			expect(atlas.meta.image).toBe(`../${sheet}`);
			expect(atlas.meta.size).toEqual({ w: 128, h: 128 });
			expect(atlas.pixeldoll).toEqual({
				item: 'base',
				layer: 'main',
				slot: 'body',
				role: 'fg',
				z: 10,
				anim: 'walk'
			});
			expect(Object.keys(atlas.frames)).toEqual([
				'walk_south_0',
				'walk_south_1',
				'walk_east_0',
				'walk_east_1'
			]);
			expect(atlas.frames.walk_east_1).toMatchObject({
				frame: { x: 64, y: 64, w: 64, h: 64 },
				pivot: { x: 0.5, y: 60 / 64 }
			});
		}
		const hat = h.textures.get(api.texKey(loaded, 'hat', 'main', 'walk')).atlas;
		expect(hat.meta.size).toEqual({ w: 192, h: 192 });
		expect(hat.frames.walk_east_1).toMatchObject({
			frame: { x: 96, y: 96, w: 96, h: 96 },
			pivot: { x: 0.5, y: 76 / 96 }
		});
		const paintedUpper = doll.texture(loaded.items[0], loaded.items[0].layers[0], 'walk', 'upper');
		expect([...h.textures.get(paintedUpper).canvas.pixels]).toEqual([0, 0, 255, 255]);
		expect(h.textures.get(paintedUpper).atlas.meta.image).toBe(`../${upper}`);
	}
);

test.each([
	{ durations: [80, 180, 100] },
	{ durations: [100, 100, 100] },
	{ durations: [30, 100, 180] }
])(
	'generated Phaser loader preserves $durations repeated-frame timing and avoids unsupported rows',
	async ({ durations }) => {
		const m = fixture(),
			api = runtime(),
			h = sceneHarness();
		browserHarness(m);
		m.rig.animations[0].frames.forEach((frame, i) => {
			frame.ms = durations[i];
		});
		const loaded = await api.loadPaperdoll(h.scene, 'assets/hero');
		expect(h.animations.size).toBe(1);
		const animation = [...h.animations.values()][0];
		expect(animation.repeat).toBe(-1);
		expect(animation.duration).toBe(durations.reduce((total, ms) => total + ms, 0));
		// Tagged Phaser 3.80.1, 3.90.0 and 4.1.0 use a nonzero per-frame duration instead of their base interval.
		expect(
			animation.frames.map((f: any) => f.duration || animation.duration / animation.frames.length)
		).toEqual(durations);
		expect(animation.frames.map((f: any) => f.frame)).toEqual([
			'walk_south_1',
			'walk_south_0',
			'walk_south_1'
		]);
		expect(h.scene.load.queued[0].url).toBe('https://game.test/assets/hero/sources/body.png');
		expect(await api.loadPaperdoll(h.scene, 'assets/hero/')).toBe(loaded);
		await api.loadPaperdoll(h.scene, 'assets/other/');
		expect(h.animations.size).toBe(2);
		m.rig.animations[0].loop = false;
		await api.loadPaperdoll(h.scene, 'assets/once/');
		expect([...h.animations.values()].at(-1).repeat).toBe(0);
	}
);

test('concurrent scenes share a folder load through the game-global TextureManager', async () => {
	const m = fixture(),
		api = runtime(),
		first = sceneHarness(),
		second = sceneHarness();
	browserHarness(m);
	second.scene.textures = first.scene.textures;
	second.scene.anims = first.scene.anims;
	const [a, b] = await Promise.all([
		api.loadPaperdoll(first.scene, '/hero/'),
		api.loadPaperdoll(second.scene, '/hero/')
	]);
	expect(a).toBe(b);
	expect(first.scene.load.queued).toHaveLength(4);
	expect(second.scene.load.queued).toHaveLength(0);
	expect(
		vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('manifest.json'))
	).toHaveLength(1);
});

test('a scene that shuts down mid-load rejects and evicts the shared load, so the folder can load again', async () => {
	const m = fixture(),
		api = runtime(),
		h = sceneHarness();
	browserHarness(m);
	const stopped = api.loadPaperdoll(h.scene, '/hero/');
	h.scene.events.emit('shutdown');
	await expect(stopped).rejects.toThrow('shut down before the load finished');
	expect(h.scene.events.listenerCount('shutdown')).toBe(0);
	// the stopped load was evicted: loading the folder again runs a fresh load
	const loaded = await api.loadPaperdoll(h.scene, '/hero/');
	expect(loaded.rig.baseItem).toBe('base');
	expect(h.scene.load.queued).toHaveLength(4);
});

test('generated Phaser runtime recolors source pixels per owner, resolves linked presets and tucked layers, and restores defaults', async () => {
	const m = fixture(),
		api = runtime(),
		h = sceneHarness();
	browserHarness(m);
	const loaded = await api.loadPaperdoll(h.scene, '/hero/');
	const doll = new api.Paperdoll(h.scene, 0, 0, loaded);
	expect(doll.nodes.every((n: any) => !n.sprite.visible)).toBe(true);
	doll.play('walk', 'south');
	const body = doll.body,
		hair = doll.nodes[1].sprite;
	expect([...h.textures.get(body.key).canvas.pixels]).toEqual([0, 0, 255, 255]);
	expect([...h.textures.get(hair.key).canvas.pixels]).toEqual([0, 255, 255, 255]);
	expect(hair.key).toContain('hair~hat');
	expect(h.textures.get(doll.nodes[2].sprite.key).getSourceImage).toBeTruthy();
	const atlas = h.textures.get(body.key).atlas.frames.walk_south_1;
	expect(atlas.pivot).toEqual({ x: 0.5, y: 60 / 64 });
	doll.applyPreset(loaded.presets[1]);
	expect([...h.textures.get(body.key).canvas.pixels]).toEqual([255, 0, 0, 255]);
	expect([...h.textures.get(hair.key).canvas.pixels]).toEqual([255, 0, 255, 255]);
	expect(hair.key).not.toContain('hair~hat');
	expect(doll.nodes[2].sprite.visible).toBe(false);
	doll.setVariants({});
	expect([...h.textures.get(body.key).canvas.pixels]).toEqual([0, 0, 255, 255]);
	expect(loaded.presets[0].variants).toEqual({});
	expect(() => doll.play('walk', 'east')).toThrow('unavailable');
	expect(() => doll.equip('body', null)).toThrow('invalid equipment');
	expect(() => doll.equip('hair', 'hat')).toThrow('invalid equipment');
	doll.destroy();
	expect(doll.container.destroy).toHaveBeenCalledOnce();
});

test('Phaser recolors a translucent ramp pixel from the exact source PNG bytes', async () => {
	const m = fixture(),
		api = runtime(),
		h = sceneHarness([52, 100, 151, 64]); // RGB after a Canvas 2D round trip at alpha 64
	m.materials[0].ramp = ['#326496'];
	browserHarness(m, [50, 100, 150, 64]);
	const loaded = await api.loadPaperdoll(h.scene, '/hero/');
	const doll = new api.Paperdoll(h.scene, 0, 0, loaded);
	doll.play('walk', 'south');
	expect([...h.textures.get(doll.body.key).canvas.pixels]).toEqual([0, 0, 255, 64]);
});

test('Phaser accepts outfit IDs and rejects unknown outfits without clearing equipment or colors', async () => {
	const m = fixture(),
		api = runtime(),
		h = sceneHarness();
	browserHarness(m);
	const loaded = await api.loadPaperdoll(h.scene, '/hero/');
	const doll = new api.Paperdoll(h.scene, 0, 0, loaded);
	doll.play('walk', 'south');
	doll.applyPreset('two');
	expect(doll.equipped).toEqual({ hair: 'hair', head: null, body: 'base' });
	expect(doll.variants).toEqual({ skin: 'red' });
	const before = { items: { ...doll.equipped }, variants: { ...doll.variants } };
	expect(() => doll.applyPreset('missing')).toThrow('unknown outfit');
	expect(doll.equipped).toEqual(before.items);
	expect(doll.variants).toEqual(before.variants);
	doll.applyPreset(loaded.presets[0]);
	expect(doll.equipped.head).toBe('hat');
	expect(doll.variants).toEqual({});
});

test('generated loader reports HTTP failures and removes partial textures before retry', async () => {
	const m = fixture(),
		api = runtime(),
		h = sceneHarness();
	browserHarness(m);
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => ({ ok: false, status: 404 }))
	);
	await expect(api.loadPaperdoll(h.scene, '/bad/')).rejects.toThrow('HTTP 404');
	expect(h.textures.size).toBe(0);
	browserHarness(m);
	const fetchFile = fetch;
	vi.stubGlobal('fetch', (url: string) =>
		url.endsWith('sources/body.png') ? new Response('invalid PNG') : fetchFile(url)
	);
	await expect(api.loadPaperdoll(h.scene, '/hero/')).rejects.toThrow(
		'https://game.test/hero/sources/body.png: png: not a PNG'
	);
	expect(h.scene.load.queued).toHaveLength(0);
	expect(h.textures.size).toBe(0);
	browserHarness(m);
	h.scene.load.fail = true;
	await expect(api.loadPaperdoll(h.scene, '/hero/')).rejects.toThrow(
		'failed to load https://game.test/hero/layers/hair.png'
	);
	expect(h.textures.size).toBe(0);
	expect(h.animations.size).toBe(0);
	h.scene.load.fail = false;
	h.scene.load.queued = [];
	await expect(api.loadPaperdoll(h.scene, '/hero/')).resolves.toHaveProperty('name', m.name);
});

test('generated runtime keeps stable equal-depth order and applies most-specific cell overrides', async () => {
	const m = fixture(),
		api = runtime(),
		h = sceneHarness();
	browserHarness(m);
	const loaded = await api.loadPaperdoll(h.scene, '/hero/');
	loaded.slots[1].zOverrides = [
		{ layer: 'fg', anim: 'walk', z: 40 },
		{ layer: 'fg', cell: 1, z: 5 }
	];
	const doll = new api.Paperdoll(h.scene, 0, 0, loaded);
	doll.play('walk', 'south');
	expect(doll.container.list).toEqual([
		doll.nodes[1].sprite,
		doll.nodes[0].sprite,
		doll.nodes[2].sprite
	]);
	loaded.slots[1].zOverrides = [];
	doll.sync();
	expect(doll.container.list).toEqual(doll.nodes.map((node: any) => node.sprite));
});

test('generated runtime keeps the later slot visible when two equipped items hide each other (two-handed items)', async () => {
	const m = fixture(),
		api = runtime(),
		h = sceneHarness();
	m.slots.push({ id: 'off_hand', z: 140 } as never, { id: 'main_hand', z: 150 } as never);
	for (const [id, slot, other] of [
		['bow', 'off_hand', 'main_hand'],
		['greatsword', 'main_hand', 'off_hand']
	])
		m.items.push({
			id,
			slot,
			hides: [other],
			materials: [],
			layers: [{ id: 'main', role: 'fg', z: 140, sheets: { walk: `layers/${id}.png` } }]
		} as never);
	browserHarness(m);
	const doll = new api.Paperdoll(h.scene, 0, 0, await api.loadPaperdoll(h.scene, '/hero/'));
	doll.play('walk', 'south');
	const shown = (slot: string) => doll.nodes.find((n: any) => n.slot.id === slot).sprite.visible;
	doll.equip('off_hand', 'bow');
	doll.equip('main_hand', 'greatsword');
	expect([shown('main_hand'), shown('off_hand')]).toEqual([true, false]);
	doll.equip('main_hand', null);
	expect(shown('off_hand')).toBe(true);
});

test('Phaser stows a held item on its own role node and keeps the flag through equipment changes', async () => {
	const m = fixture(),
		api = runtime(),
		h = sceneHarness();
	m.slots.push({ id: 'main_hand', class: 'held', z: 150 } as never);
	for (const [id, role, extra] of [
		['sword', 'fg', {}],
		['sword@stowed', 'stow_back', { variantOf: 'sword', stowed: true }],
		['dagger', 'fg', {}]
	] as const)
		m.items.push({
			id,
			slot: 'main_hand',
			materials: [],
			...extra,
			layers: [{ id: 'main', role, z: 150, sheets: { walk: `layers/${id}.png` } }]
		} as never);
	browserHarness(m);
	const doll = new api.Paperdoll(h.scene, 0, 0, await api.loadPaperdoll(h.scene, '/hero/'));
	doll.play('walk', 'south');
	doll.equip('main_hand', 'sword');
	const node = (role: string) =>
		doll.nodes.find((n: any) => n.slot.id === 'main_hand' && n.role === role).sprite.visible;
	expect([doll.isStowed(), node('fg'), node('stow_back')]).toEqual([false, true, false]);
	doll.setStowed(true);
	expect([doll.shown('main_hand'), node('fg'), node('stow_back')]).toEqual([
		'sword@stowed',
		false,
		true
	]);
	doll.equip('main_hand', 'dagger');
	expect([doll.isStowed(), node('fg'), node('stow_back')]).toEqual([true, false, false]);
});

test('Phaser plays a one-shot over its native walk clock, with optional precut stacks', () => {
	const m = fixture(),
		h = sceneHarness(),
		api = runtime();
	const walk = m.rig.animations[0];
	const slash = {
		...walk,
		id: 'slash',
		frames: [
			{ cell: 0, ms: 60 },
			{ cell: 1, ms: 40 }
		]
	};
	walk.directions = ['south', 'east'];
	m.rig.animations.push(slash);
	m.materials = [];
	for (const item of m.items)
		for (const layer of item.layers) {
			layer.actionSheets = { lower: { walk: 'low.png' }, upper: { slash: 'up.png' } };
		}
	for (const dir of ['south', 'east'])
		h.animations.set(api.animKey(m, 'walk', dir), {
			frames: [{ frame: `walk_${dir}_1` }, { frame: `walk_${dir}_0` }]
		});
	const doll = new api.Paperdoll(h.scene, 0, 0, m, 'two');
	doll.play('walk', 'south');
	doll.body.anims.currentFrame.index = 1;
	expect(doll.canLayerAction('slash', 'south')).toBe(false);
	expect(doll.playAction('slash', 'south')).toBe('full');
	expect(doll.actionPlaying).toBe(true);
	expect(() => doll.play('unavailable', 'south')).toThrow('unavailable');
	expect(doll.actionPlaying).toBe(true);
	h.scene.events.emit('update', 100, 100);
	expect(doll.actionPlaying).toBe(false);
	expect(doll.body.frame).toBe('walk_south_1');
	m.actionLayers = {
		planes: [
			{
				clip: 'walk',
				part: 'lower',
				anchors: [
					{
						direction: 'south',
						cells: [
							[32, 32],
							[32, 32]
						]
					}
				]
			},
			{
				clip: 'slash',
				part: 'upper',
				anchors: [
					{
						direction: 'south',
						cells: [
							[32, 32],
							[32, 32]
						]
					}
				]
			}
		],
		pairs: [
			{
				walk: 'walk',
				action: 'slash',
				direction: 'south',
				upperCells: 2,
				blocked: ['hat'],
				cells: [
					{ x: 0, y: 0 },
					{ x: 0, y: 0 },
					{ x: 2, y: -1 },
					{ x: 2, y: -1 }
				]
			}
		]
	};
	expect(doll.canLayerAction('slash', 'south')).toBe(true);
	expect(doll.playAction('slash', 'south')).toBe('full');
	doll.setActionLayering(true);
	expect(doll.playAction('slash', 'south')).toBe('layered');
	expect(doll.actionNodes.filter((node: { visible: boolean }) => node.visible)).toEqual(
		expect.arrayContaining([expect.objectContaining({ x: 2, y: -1, frame: 'slash_south_0' })])
	);
	doll.setVariants({});
	doll.equip('hair', null);
	doll.setActionLayering(false);
	doll.setDirection('east');
	doll.body.anims.setCurrentFrame(h.scene.anims.get(api.animKey(m, 'walk', 'east')).frames[1]);
	h.scene.events.emit('update', 60, 60);
	const shownFrames = () =>
		doll.actionNodes
			.filter((node: { visible: boolean }) => node.visible)
			.map((node: { frame: string }) => node.frame);
	expect(shownFrames()).toEqual(['walk_south_1', 'slash_south_1']);
	doll.setDirection('south');
	expect(shownFrames()).toEqual(['walk_south_0', 'slash_south_1']);
	expect(doll.action.elapsed).toBe(60);
	expect(() => doll.playAction('unavailable', 'south')).toThrow('unavailable');
	h.scene.events.emit('update', 99, 39);
	expect(doll.action.layered).toBe(true);
	h.scene.events.emit('update', 100, 1);
	expect(doll.actionPlaying).toBe(false);
	doll.setActionLayering(true);
	expect(doll.playAction('slash', 'south')).toBe('layered');
	doll.setDirection('east');
	doll.equip('hair', null);
	expect(doll.action.layered).toBe(true);
	doll.equip('head', 'hat');
	expect(doll.action.layered).toBe(false);
	doll.equip('head', null);
	doll.setDirection('south');
	expect(doll.action.layered).toBe(false);
	expect(doll.actionPlaying).toBe(true);
	doll.play('walk', 'south');
	expect(doll.actionPlaying).toBe(false);
	expect(h.scene.events.listenerCount('update')).toBe(0);
});
