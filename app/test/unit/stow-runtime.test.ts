import { expect, test } from 'vitest';
import { GDEVELOP_RUNTIME } from '../../src/lib/export/gdevelop.ts';
import { javascriptRuntime } from '../../src/lib/export/javascript.ts';
import {
	canExportLayerAction,
	compareDraws,
	drawList,
	equipped,
	exportedActionDraws,
	exportOutfit,
	shownItems
} from '../../src/lib/runtime/paperdoll.js';
import type { Manifest } from '../../src/lib/store/manifest.ts';

const layer = (id: string, role: string, z: number, upper = false) => ({
	id,
	role,
	z,
	sheets: { walk: `layers/${id}-walk.png`, slash: `layers/${id}-slash.png` },
	...(upper
		? {
				actionSheets: {
					...(id === 'base' ? { lower: { walk: `layers/${id}-lower.png` } } : {}),
					upper: { slash: `layers/${id}-upper.png` }
				}
			}
		: {})
});
const item = (id: string, slot: string, extra: object = {}, role = 'fg', z = 140) => ({
	id,
	slot,
	materials: [],
	layers: [layer(id.replace(/[@~]/g, '-'), role, z, true)],
	...extra
});

/** A doll with held slots: a sword with a stowed look, a dagger without one, a two-handed greatsword with one. */
const fixture = () =>
	({
		name: 'Hero',
		exportId: 'hero',
		rig: {
			baseItem: 'base',
			baseHash: 'sha256:base',
			cell: { w: 64, h: 64 },
			pivot: { x: 32, y: 60 },
			directions: [{ id: 'south' }, { id: 'north' }],
			animations: [
				{ id: 'walk', cells: 2, loop: true, frames: [{ cell: 0, ms: 100 }] },
				{ id: 'slash', cells: 2, loop: false, frames: [{ cell: 0, ms: 100 }] }
			]
		},
		materials: [],
		slots: [
			{ id: 'body', z: 10 },
			{ id: 'hair', z: 110 },
			{ id: 'head', z: 120, clips: ['hair'] },
			{
				id: 'main_hand',
				class: 'held',
				anchor: 'hand_r',
				z: 140,
				zOverrides: [
					{ layer: 'stow_back', dir: 'south', z: 5 },
					{ layer: 'stow_back', dir: 'north', z: 95 }
				]
			},
			{ id: 'off_hand', class: 'held', anchor: 'hand_l', z: 150 }
		],
		items: [
			item('base', 'body', {}, 'fg', 10),
			item('hair', 'hair', {}, 'fg', 110),
			item('hair~hat', 'hair', { variantOf: 'hair', under: 'hat' }, 'fg', 110),
			item('hat', 'head', {}, 'fg', 120),
			item('sword', 'main_hand'),
			item('sword@stowed', 'main_hand', { variantOf: 'sword', stowed: true }, 'stow_back'),
			item('dagger', 'main_hand'),
			item('greatsword', 'main_hand', { hides: ['off_hand'] }),
			item(
				'greatsword@stowed',
				'main_hand',
				{ variantOf: 'greatsword', stowed: true },
				'stow_back'
			),
			item('shield', 'off_hand', {}, 'fg', 150)
		],
		presets: [{ id: 'hero', items: { body: 'base' }, variants: {} }]
	}) as unknown as Manifest;

const ids = (m: Manifest, items: Record<string, string | null>, stowed?: boolean) =>
	shownItems(m, equipped(m, { body: 'base', ...items }), stowed).map(({ id }) => id);

test('while stowed a held item shows its stowed look or nothing, and other slots keep their variants', () => {
	const m = fixture();
	const gear = { hair: 'hair', head: 'hat', main_hand: 'sword', off_hand: 'shield' };
	expect(ids(m, gear)).toEqual(['base', 'hair~hat', 'hat', 'sword', 'shield']);
	expect(ids(m, gear, true)).toEqual(['base', 'hair~hat', 'hat', 'sword@stowed']);
	expect(ids(m, { main_hand: 'dagger' }, true)).toEqual(['base']);
	expect(ids(m, { main_hand: 'dagger' }, false)).toEqual(['base', 'dagger']);
});

test('a stowed two-hander still hides the off hand and draws on the back by facing', () => {
	const m = fixture();
	const gear = { main_hand: 'greatsword', off_hand: 'shield' };
	const draws = (dir: 'south' | 'north', stowed: boolean) =>
		drawList(m, gear, 'walk', dir, 0, stowed).map((d) => [d.item.id, d.z]);
	expect(draws('south', false)).toEqual([
		['base', 10],
		['greatsword', 140]
	]);
	expect(draws('south', true)).toEqual([
		['greatsword@stowed', 5],
		['base', 10]
	]);
	expect(draws('north', true)).toEqual([
		['base', 10],
		['greatsword@stowed', 95]
	]);
});

test('roles order equal draws bg, fg, then any other role, so the comparator is total', () => {
	const m = fixture();
	const sword = m.items.find(({ id }) => id === 'sword')!;
	const draws = ['stow_back', 'fg', 'bg'].map((role) => ({
		item: sword,
		layer: { ...sword.layers[0], role } as never,
		z: 7
	}));
	const compare = compareDraws(m);
	expect([...draws].sort(compare).map(({ layer }) => (layer as { role: string }).role)).toEqual([
		'bg',
		'fg',
		'stow_back'
	]);
	for (const left of draws)
		for (const right of draws)
			expect(Math.sign(compare(left, right)) === -Math.sign(compare(right, left))).toBe(true);
});

test('omission rows name the shown id, and the reduced outfit is remembered per stowed flag', () => {
	const m = fixture();
	m.export = {
		omissions: [{ clip: 'slash', direction: 'south', items: ['sword@stowed'] }]
	} as never;
	const gear = { body: 'base', main_hand: 'sword' };
	expect(exportOutfit(m, gear, 'slash', 'south')).toBe(gear);
	expect(exportOutfit(m, gear, 'slash', 'south', true)).toEqual({ ...gear, main_hand: null });
	expect(exportOutfit(m, gear, 'slash', 'south', false)).toBe(gear);
	expect(exportOutfit(m, gear, 'slash', 'north', true)).toBe(gear);
	m.export = { omissions: [{ clip: 'slash', direction: 'south', items: ['sword'] }] } as never;
	expect(exportOutfit(m, gear, 'slash', 'south', true)).toBe(gear);
	expect(exportOutfit(m, gear, 'slash', 'south')).toEqual({ ...gear, main_hand: null });
});

test('a layered attack while stowed keeps the weapon on the back and checks the stowed look', () => {
	const m = fixture();
	m.actionLayers = {
		planes: [
			{ clip: 'walk', part: 'lower', anchors: [{ direction: 'south', cells: [[32, 40]] }] },
			{ clip: 'slash', part: 'upper', anchors: [{ direction: 'south', cells: [[32, 40]] }] }
		],
		pairs: [
			{
				walk: 'walk',
				action: 'slash',
				direction: 'south',
				upperCells: 2,
				blocked: ['sword'],
				cells: [{ x: 0, y: 0 }, null, null, null]
			}
		]
	};
	const gear = { body: 'base', main_hand: 'sword' };
	expect(canExportLayerAction(m, gear, 'walk', 'south', 'slash')).toBe(false);
	expect(canExportLayerAction(m, gear, 'walk', 'south', 'slash', true)).toBe(true);
	const pose = { direction: 'south', cell: 0 } as const;
	const draws = exportedActionDraws(
		m,
		gear,
		{ ...pose, clip: 'slash' },
		{ ...pose, clip: 'walk' },
		true,
		true
	);
	expect(draws.map((d) => [d.item.id, d.part])).toEqual([
		['sword@stowed', 'upper'],
		['base', 'lower'],
		['base', 'upper']
	]);
});

test('the JavaScript and GDevelop controllers stow on request and keep it through equipment changes', async () => {
	const m = fixture();
	const shown = (draws: { item: string | { id: string } }[]) =>
		draws.map((d) => (typeof d.item === 'string' ? d.item : d.item.id));
	const { Paperdoll } = await import(
		`data:text/javascript;base64,${Buffer.from(javascriptRuntime.files[0].data as string).toString('base64')}`
	);
	const doll = new Paperdoll({ manifest: m }, { items: { main_hand: 'sword' }, variants: {} });
	doll.play('walk', 'south');
	expect(doll.isStowed()).toBe(false);
	expect(shown(doll.layers())).toEqual(['base', 'sword']);
	doll.setStowed(true);
	expect(doll.isStowed()).toBe(true);
	expect(shown(doll.layers())).toEqual(['sword@stowed', 'base']);
	doll.equip('main_hand', 'dagger');
	expect([doll.isStowed(), shown(doll.layers())]).toEqual([true, ['base']]);
	expect(() => doll.equip('main_hand', 'sword@stowed')).toThrow('invalid equipment');
	doll.applyPreset({ items: { main_hand: 'sword' }, variants: {} });
	doll.setStowed(0);
	expect([doll.isStowed(), shown(doll.layers())]).toEqual([false, ['base', 'sword']]);

	const visible: string[] = [];
	const scene = {
		createObject: (name: string) => {
			const node = {
				hide: (hidden = true) => {
					const at = visible.indexOf(name);
					if (hidden && at >= 0) visible.splice(at, 1);
					else if (!hidden && at < 0) visible.push(name);
				},
				setLayer() {},
				flipX() {},
				setAnimationName() {},
				setAnimationFrame() {},
				pauseAnimation() {},
				setPosition() {},
				setZOrder() {},
				updatePreRender() {},
				getRendererObject: () => ({}),
				deleteFromScene() {}
			};
			return node;
		},
		getGame: () => ({ getImageManager: () => ({ getPIXITexture: () => ({}) }) })
	};
	const names = Object.fromEntries(
		m.items.map((i) => [i.id, Object.fromEntries(i.layers.map((l) => [l.id, i.id]))])
	);
	const create = new Function(GDEVELOP_RUNTIME + '\nreturn createPixelDoll;')();
	const d = create(scene, m, names, 0, 0, { items: { main_hand: 'sword' }, variants: {} });
	d.play('walk', 'south');
	expect([d.isStowed(), [...visible].sort()]).toEqual([false, ['base', 'sword']]);
	expect(d.setStowed(true)).toBe(d);
	expect([d.isStowed(), [...visible].sort()]).toEqual([true, ['base', 'sword@stowed']]);
	d.equip('main_hand', 'dagger');
	expect([d.isStowed(), visible]).toEqual([true, ['base']]);
});

test('an off hand stows alone: its stowed look draws with the main hand empty', () => {
	const m = fixture();
	m.items.push(
		item('shield@stowed', 'off_hand', { variantOf: 'shield', stowed: true }, 'stow_back') as never
	);
	expect(ids(m, { off_hand: 'shield' }, true)).toEqual(['base', 'shield@stowed']);
	expect(ids(m, { off_hand: 'shield' }, false)).toEqual(['base', 'shield']);
});

test('stowing mid-clip in the JavaScript controller keeps the playing frame', async () => {
	const m = fixture();
	m.rig.animations[0].frames = [
		{ cell: 0, ms: 100 },
		{ cell: 1, ms: 100 }
	];
	const { Paperdoll } = await import(
		`data:text/javascript;base64,${Buffer.from(javascriptRuntime.files[0].data as string).toString('base64')}`
	);
	const doll = new Paperdoll({ manifest: m }, { items: { main_hand: 'sword' }, variants: {} });
	doll.play('walk', 'south');
	doll.update(150);
	expect(doll.cell).toBe(1);
	doll.setStowed(true);
	expect(doll.cell).toBe(1);
	const stowed = doll.layers().find((d: { item: string }) => d.item === 'sword@stowed');
	expect(stowed.sx).toBe(64);
	doll.update(30);
	doll.setStowed(false);
	expect(doll.cell).toBe(1);
	doll.update(30);
	expect(doll.cell).toBe(0);
});

test('playRole attacks draw stowed items in the JavaScript and GDevelop controllers; play stays raw', async () => {
	const m = fixture();
	m.export = {
		roles: {
			walk: [{ clip: 'walk', directions: ['south', 'north'] }],
			attack: [{ clip: 'slash', directions: ['south', 'north'] }]
		}
	} as Manifest['export'];
	const { Paperdoll } = await import(
		`data:text/javascript;base64,${Buffer.from(javascriptRuntime.files[0].data as string).toString('base64')}`
	);
	const doll = new Paperdoll({ manifest: m }, { items: { main_hand: 'sword' }, variants: {} });
	doll.setStowed(true);
	doll.playRole('walk', 'south');
	expect(doll.isStowed()).toBe(true);
	doll.play('slash', 'south');
	expect(doll.isStowed()).toBe(true);
	doll.playRole('attack', 'south');
	expect(doll.isStowed()).toBe(false);

	const scene = {
		createObject: () => ({
			hide() {},
			setLayer() {},
			flipX() {},
			setAnimationName() {},
			setAnimationFrame() {},
			pauseAnimation() {},
			setPosition() {},
			setZOrder() {},
			updatePreRender() {},
			getRendererObject: () => ({}),
			deleteFromScene() {}
		}),
		getGame: () => ({ getImageManager: () => ({ getPIXITexture: () => ({}) }) })
	};
	const names = Object.fromEntries(
		m.items.map((i) => [i.id, Object.fromEntries(i.layers.map((l) => [l.id, i.id]))])
	);
	const create = new Function(GDEVELOP_RUNTIME + '\nreturn createPixelDoll;')();
	const d = create(scene, m, names, 0, 0, { items: { main_hand: 'sword' }, variants: {} });
	d.setStowed(true);
	d.playRole('walk', 'south');
	expect(d.isStowed()).toBe(true);
	d.playRole('attack', 'south');
	expect(d.isStowed()).toBe(false);
});
