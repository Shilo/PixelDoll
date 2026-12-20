import { expect, test, vi } from 'vitest';
import {
	croppedThumbnail,
	characterStill,
	keepThumbnails,
	newest,
	stills
} from '../../src/studio/experience/thumbnails.svelte.ts';
import {
	castLook,
	castStill,
	castVariant,
	mountedStill
} from '../../src/studio/experience/castMount.ts';
import { experience } from '../../src/studio/experience/state.svelte.ts';

// The experience module is a Svelte rune module; plain state is enough for this logic.
vi.hoisted(() => Object.assign(globalThis, { $state: <T>(value: T) => value }));
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash, DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import { readFile } from 'node:fs/promises';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { crop } from '../../src/studio/model.ts';
import {
	buildPresentation,
	renderPresentation,
	portraitStill
} from '../../src/studio/experience/presentation.ts';
import { setMountResolver } from '../../src/studio/experience/mountSource.ts';

// Riders sit on the bundled Griffin, every character's default mount (mount-link.ts).
const griffin = await loadFixture(
	async (path) =>
		new Uint8Array(
			await readFile(new URL('../../public/fixtures/griffin/' + path, import.meta.url))
		)
);
setMountResolver(
	() => ({
		kind: 'character',
		mount: {
			id: 'fixture:griffin',
			name: 'Griffin',
			project: griffin,
			items: { body: griffin.manifest.rig.baseItem }
		}
	}),
	() => 0
);

test('selected thumbnails share composition and cropping until their outfit or artwork changes', async () => {
	const project = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL('../../public/fixtures/s2/' + path, import.meta.url)))
	);
	const items = project.manifest.presets[0].items;
	const first = characterStill(project, items, 1);
	const crop = croppedThumbnail(first.image!);
	expect(characterStill(project, { ...items }, 1)).toBe(first);
	expect(croppedThumbnail(characterStill(project, items, 1).image!)).toBe(crop);
	expect(first.facts.frame).toBe('64×64 px');
	expect(first.facts.counts).toEqual([
		{ key: 'export.count.directions', vars: { count: 4 } },
		{ key: 'import.count.states', vars: { count: 1 } },
		{ key: 'export.count.moves', vars: { count: 2 } },
		{ key: 'export.count.items', vars: { count: 6 } }
	]);
	expect(first.bodySize).not.toBeNull();
	const unequipped = Object.fromEntries(Object.keys(items).map((slot) => [slot, null]));
	const changed = characterStill(project, unequipped, 1);
	expect(changed).not.toBe(first);
	expect(changed.image?.data).not.toEqual(first.image?.data);
	expect(changed.bodySize).toEqual(first.bodySize);
	expect(characterStill(project, unequipped, 1)).toBe(changed);
	const revised = characterStill(project, unequipped, 2);
	expect(revised).not.toBe(changed);
	expect(characterStill(project, unequipped, 2)).toBe(revised);
	const replaced = { ...project };
	expect(characterStill(replaced, unequipped, 2)).not.toBe(revised);
});

test('character list crops are shared per still image and preserve all visible pixels', () => {
	const image = makeImg(80, 64);
	image.data.set([30, 60, 90, 1], (7 * 80 + 6) * 4);
	image.data.set([90, 60, 30, 255], (51 * 80 + 69) * 4);
	const cropped = croppedThumbnail(image)!;
	expect([cropped.w, cropped.h]).toEqual([64, 45]);
	expect([...cropped.data.slice(0, 4)]).toEqual([30, 60, 90, 1]);
	expect([...cropped.data.slice(-4)]).toEqual([90, 60, 30, 255]);
	expect(croppedThumbnail(image)).toBe(cropped);
	expect(croppedThumbnail(cropped)).toBe(cropped);
	expect([image.w, image.h]).toEqual([80, 64]);
	const replacement = makeImg(80, 64);
	replacement.data.set([1, 2, 3, 255], (20 * 80 + 10) * 4);
	expect(croppedThumbnail(replacement)).not.toBe(cropped);
	expect(croppedThumbnail(replacement)?.w).toBe(1);
	const empty = makeImg(64, 64);
	expect(croppedThumbnail(empty)).toBeNull();
	expect(croppedThumbnail(empty)).toBeNull();
});

test('a complete listing drops the thumbnails of characters no longer listed', () => {
	const frame = { x: 0, y: 0, w: 64, h: 64 };
	const still = {
		look: '',
		image: null,
		frame,
		body: frame,
		bodySize: null,
		facts: { frame: '', counts: [], totals: { directions: 0, states: 0, moves: 0, items: 0 } }
	};
	stills.set('rig-kept', still);
	stills.set('rig-deleted', still);
	newest.set('rig-deleted', { look: '', reading: true }); // a read still running for it
	keepThumbnails(new Set(['fixture:s2', 'rig-kept']));
	expect([...stills.keys()]).toEqual(['rig-kept']);
	expect(newest.has('rig-deleted')).toBe(false);
});

test('static outfit trimming preserves the full padded weapon silhouette and faint edge pixels', async () => {
	const project = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL('../../public/fixtures/s2/' + path, import.meta.url)))
	);
	const weapon = project.manifest.items.find((item) => item.id === 'sword_steel')!;
	const image = makeImg(160, 96);
	image.data.set([220, 30, 50, 1], (5 * 160 + 2) * 4);
	image.data.set([50, 30, 220, 255], (90 * 160 + 157) * 4);
	const hash = `sha256:${'f'.repeat(64)}` as const;
	project.images.set(hash, image);
	weapon.layers = [
		{
			id: 'fg',
			role: 'fg',
			z: 200,
			cell: { w: 160, h: 96 },
			pivot: { x: 80, y: 80 },
			cells: Object.fromEntries(
				project.manifest.rig.animations.map((clip) => [clip.id, { south: [hash] }])
			)
		}
	];
	const assets = buildPresentation(project);
	const still = renderPresentation(assets, { main_hand: weapon.id }, portraitStill(assets));
	const trimmed = crop(still.image!)!;
	expect([still.image!.w, still.image!.h]).toEqual([160, 96]);
	expect([trimmed.w, trimmed.h]).toEqual([156, 86]);
	expect([...trimmed.data.slice(0, 4)]).toEqual([220, 30, 50, 1]);
	expect([...trimmed.data.slice(-4)]).toEqual([50, 30, 220, 255]);
	const visible = (pixels: Uint8ClampedArray) =>
		pixels.filter((value, index) => index % 4 === 3 && value > 0).length;
	expect(visible(trimmed.data)).toBe(visible(still.image!.data));
});

test('the selection cast rides the mount on its feet, at the standing size, only while the mount shows', async () => {
	const project = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL('../../public/fixtures/s2/' + path, import.meta.url)))
	);
	const items = project.manifest.presets[0].items;
	const plain = characterStill(project, items);
	const groundRow = (still: typeof plain) => still.frame.y + still.body.h - still.body.y;
	try {
		experience.mountShown = true;
		experience.mountLegs = 'none';
		const mounted = mountedStill('cast-test', project, items)!;
		expect(mountedStill('cast-test', project, items)).toBe(mounted);
		// The same standing body keeps every character's cast size; the mount's feet stand on the ground row.
		expect(mounted.body).toEqual(plain.body);
		const bottom = (image: NonNullable<typeof plain.image>) => {
			for (let i = image.data.length - 1; i >= 0; i -= 4)
				if (image.data[i]) return Math.floor(i / 4 / image.w) + 1;
			return 0;
		};
		expect(bottom(mounted.image!) - groundRow(mounted)).toBe(0);
		// The rider sits above the ground, so it is drawn higher than when standing.
		const top = (image: NonNullable<typeof plain.image>) => {
			for (let i = 3; i < image.data.length; i += 4)
				if (image.data[i]) return Math.floor(i / 4 / image.w);
			return image.h;
		};
		expect(groundRow(mounted) - top(mounted.image!)).toBeGreaterThan(
			groundRow(plain) - top(plain.image!)
		);
		stills.set('cast-test', { ...plain, look: '', cast: { key: '', still: mounted } });
		expect(castStill('cast-test')).toBe(stills.get('cast-test')); // drawn with other settings
		stills.set('cast-test', {
			...plain,
			look: '',
			// Legs, Flying, Riding pose, the Live views Idle the rider falls back to and linked mount loads, then Stow.
			cast: { key: JSON.stringify([['none', false, '', '', 0], false]), still: mounted }
		});
		expect(castStill('cast-test')).toBe(mounted);
		experience.flying = true;
		expect(castStill('cast-test')).toBe(stills.get('cast-test')); // landed and flying look different
		experience.flying = false;
		experience.mountLegs = 'both';
		expect(castStill('cast-test')).toBe(stills.get('cast-test'));
		expect(mountedStill('cast-test', project, items)).not.toBe(mounted);
		experience.mountShown = false;
		expect(castStill('cast-test')).toBe(stills.get('cast-test'));
	} finally {
		stills.delete('cast-test');
		experience.mountShown = false;
		experience.mountLegs = 'far';
	}
});

test('the selection cast puts held items away while Stow is on, mounted or not; other thumbnails stay plain', async () => {
	const project = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL('../../public/fixtures/s2/' + path, import.meta.url)))
	);
	const items = project.manifest.presets[0].items;
	// From the front the Griffin's head hides the demo's sword, so mark it with a pixel beside the rider's head, where a
	// mounted still shows it.
	const sword = project.manifest.items.find(({ id }) => id === items.main_hand)!;
	const standing = sword.layers[0].cells![DEFAULT_MOVE]!.south!;
	const marked = structuredClone(project.images.get(standing[0]!)!);
	marked.data.set([255, 0, 255, 255], (14 * marked.w + 40) * 4);
	const mark = await cellHash(marked);
	project.images.set(mark, marked);
	standing[0] = mark;
	const plain = characterStill(project, items);
	try {
		expect(castVariant('cast-stow', project, items)).toEqual({ still: null });
		experience.stowed = true;
		// The demo's sword has no stowed look, so it hides: the stowed still differs from the plain one.
		const stowed = castVariant('cast-stow', project, items);
		expect(stowed).toMatchObject({ stowed: true });
		expect(stowed.mounted).toBeUndefined();
		expect(stowed.still!.image).not.toEqual(plain.image);
		expect(characterStill(project, items)).toBe(plain);
		// Without a held item there is nothing to put away.
		const held = new Set(
			project.manifest.slots.filter((slot) => slot.class === 'held').map((slot) => slot.id)
		);
		const unarmed = Object.fromEntries(
			Object.entries(items).filter(([slot]) => !held.has(slot))
		) as typeof items;
		expect(castVariant('cast-stow', project, unarmed)).toEqual({ still: null });
		stills.set('cast-stow', {
			...plain,
			look: '',
			cast: { key: JSON.stringify([false, true]), ...stowed }
		});
		expect(castStill('cast-stow')).toBe(stowed.still);
		expect(castLook('cast-stow')?.stowed).toBe(true);
		experience.mountShown = true;
		const ridden = castVariant('cast-stow', project, items);
		expect(ridden).toMatchObject({ mounted: true, stowed: true });
		// Stowed on the mount, the sword is put away exactly as if it were not worn.
		expect(ridden.still!.image).toEqual(mountedStill('cast-unarmed', project, unarmed)!.image);
		experience.stowed = false;
		expect(mountedStill('cast-stow', project, items)!.image).not.toEqual(ridden.still!.image);
		expect(castStill('cast-stow')).toBe(stills.get('cast-stow'));
	} finally {
		stills.delete('cast-stow');
		experience.stowed = false;
		experience.mountShown = false;
	}
});
