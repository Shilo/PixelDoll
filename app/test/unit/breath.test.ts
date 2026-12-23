// A free breath made from Standing's one frame (compose/breath.ts, rig/derivedClips.ts): Play mode moves rows of the
// joined frame, exports move each layer's own art, and a game must show what Play mode showed.
import { readFile } from 'node:fs/promises';
import { beforeEach, expect, test, vi } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { bakedFrame, composeCell, layerFrame, over } from '../../src/lib/compose/compose.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import {
	addDerivedClips,
	BREATHING,
	canBreathe,
	deriveClip
} from '../../src/lib/rig/derivedClips.ts';
import { cellHash, type Keypoint } from '../../src/lib/rig/rig.ts';
import type { Manifest, Project } from '../../src/lib/store/manifest.ts';
import { mountClips } from '../../src/studio/experience/characterMount.ts';
import { liveClips } from '../../src/studio/experience/liveRoles.ts';
import { exportPlayRoles } from '../../src/studio/experience/liveViews.ts';
import { PlayStep } from '../../src/studio/experience/playStep.ts';
import {
	buildPresentation,
	renderPresentation,
	resolveLive,
	withDerivedClips
} from '../../src/studio/experience/presentation.ts';
import { experience } from '../../src/studio/experience/state.svelte.ts';

vi.hoisted(() => Object.assign(globalThis, { $state: <T>(value: T) => value }));
beforeEach(() => {
	experience.liveRoles = {};
});

const joints = (neck: number, hips: number): Keypoint[] => [
	{ label: 'NECK', x: 0.5, y: neck },
	{ label: 'LEFT HIP', x: 0.45, y: hips },
	{ label: 'RIGHT HIP', x: 0.55, y: hips }
];

/** The demo character with a sword on a larger canvas, a vest that hides body pixels, and joints in two of its views. */
async function character(): Promise<Project> {
	const project = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
	);
	const { rig, items } = project.manifest;
	for (const layer of items.find(({ id }) => id === 'sword_steel')!.layers) {
		layer.cell = { w: 96, h: 100 };
		layer.pivot = { x: 48, y: 82 };
		for (const row of Object.values(layer.cells!).flatMap((dirs) => Object.values(dirs)))
			for (const [cell, hash] of row.entries()) {
				const image = hash && project.images.get(hash);
				if (!image) continue;
				const wide = makeImg(96, 100);
				over(wide, image, 48 - rig.pivot.x, 82 - rig.pivot.y);
				row[cell] = await cellHash(wide);
				project.images.set(row[cell], wide);
			}
	}
	const hidden = [30, 31, 32, 33].flatMap((y) => [28, 29, 30, 31, 32].map((x) => y * 64 + x));
	items.find(({ id }) => id === 'vest_leather')!.baseCut = {
		default: { south: [hidden], east: [hidden], north: [null] }
	};
	rig.rest = Object.fromEntries(
		(['south', 'east'] as const).map((dir) => [
			dir,
			{ hash: items[0].layers[0].cells!.default![dir]![0]!, keypoints: joints(0.5, 0.7) }
		])
	) as NonNullable<typeof rig.rest>;
	return project;
}
const worn = (project: Project) => project.manifest.presets[0].items;
const breathing = (project: Project) => {
	const clips = liveClips(project.manifest.rig.animations, { idle: BREATHING });
	return { clips, a: withDerivedClips(buildPresentation(project), clips) };
};
const rows = ({ data, w }: Img, from: number, to: number) =>
	Buffer.from(data.subarray(from * w * 4, to * w * 4));

test('Play and an exported game draw the same breath, and the feet never move', async () => {
	const project = await character();
	const items = worn(project);
	const { clips, a } = breathing(project);
	experience.liveRoles = { hero: { idle: BREATHING } };
	const { project: out, ids } = await addDerivedClips(project, [deriveClip(project, BREATHING)!]);
	const clip = ids.get(BREATHING)!;
	const frame = bakedFrame(out.manifest);
	for (const { id: direction } of project.manifest.rig.directions) {
		const p = resolveLive(a, {
			velocity: { x: 0, y: 0 },
			defaultDirection: direction,
			clips,
			items
		});
		expect(p).toMatchObject({ kind: 'animation', clip: 'default', direction, issue: null });
		const steps = p.sequence!.frames.map(({ cell }, step) => {
			const { image, hiddenItems } = renderPresentation(a, items, p, cell);
			expect(hiddenItems).toEqual([]);
			const game = composeCell(out, items, clip, direction, step, frame)!;
			expect(Buffer.compare(rows(image!, 0, frame.h), rows(game, 0, frame.h))).toBe(0);
			return image!;
		});
		const [standing, ...moved] = steps;
		// The third step has the head low over a chest that is back up; without joints that is Standing again.
		const distinct = new Set(steps.map((image) => rows(image, 0, frame.h).toString('base64')));
		expect(distinct.size).toBe(direction === 'north' ? 2 : 4);
		const legs = frame.y - 16;
		for (const image of moved)
			expect(Buffer.compare(rows(image, legs, frame.h), rows(standing, legs, frame.h))).toBe(0);
	}

	const { entries, errors } = await exportFiles(project, {
		engines: ['javascript'],
		baked: false,
		roles: exportPlayRoles('hero', project)
	});
	expect(errors).toEqual([]);
	const manifest: Manifest = JSON.parse(
		new TextDecoder().decode(entries.find(({ name }) => name === 'manifest.json')!.data as never)
	);
	expect(manifest.export!.roles!.idle!.map((role) => role.clip)).toEqual([
		'standing-breathing',
		'standing'
	]);
	expect(manifest.rig.animations.find(({ id }) => id === 'standing-breathing')).toMatchObject({
		cells: 4,
		loop: true
	});
});

test('a character with only Standing breathes in a loop, holds that pose to attack and stands still to move', async () => {
	const project = await character();
	const { rig } = project.manifest;
	rig.animations = rig.animations.filter(({ id }) => id === 'default');
	const items = worn(project);
	const { clips, a } = breathing(project);
	const play = new PlayStep();
	const step = (ms: number, x = 0) => {
		const { presentation, cell, action } = play.advance(
			{
				availability: a,
				roles: clips,
				side: false,
				mounted: false,
				items,
				layering: { on: true, waist: 0 },
				facing: 'south'
			},
			{ velocity: { x, y: 0 } },
			ms
		);
		const image = renderPresentation(a, items, presentation, cell).image!;
		return { cell, made: presentation.sequence?.derived, held: action?.held, image };
	};
	step(0);
	const looped = [600, 300, 600, 200].map((ms) => step(ms));
	expect(looped.map(({ cell }) => cell)).toEqual([1, 2, 3, 0]);
	const low = [500, 300].map((ms) => step(ms))[1];
	expect(low).toMatchObject({ cell: 2, made: BREATHING });
	play.actions.hold('mouse', () => ({ x: 0, y: -1 }));
	const attack = step(16);
	play.actions.release('mouse');
	expect(attack).toMatchObject({ cell: 2, held: true });
	expect(Buffer.compare(rows(attack.image, 0, 64), rows(low.image, 0, 64))).toBe(0);
	const moving = [600, 16].map((ms) => step(ms, 1))[1];
	expect(moving).toMatchObject({ cell: 0, held: undefined, made: undefined });
});

test('only Idle breathes, from a Standing that holds one pose, and never under a rider', async () => {
	const project = await character();
	const { animations } = project.manifest.rig;
	const breath = liveClips(animations, { idle: BREATHING });
	expect(breath).toMatchObject({
		idle: [BREATHING, 'default'],
		// Standing's legs still carry an attack while moving.
		walk: ['walk', 'default'],
		run: ['walk', 'default'],
		// A held pose makes no attack, breathing or not.
		attack: ['cross-punch', 'walk~attack']
	});
	expect(liveClips(animations, { walk: BREATHING }).walk).toEqual(['walk', 'idle', 'default']);
	expect(mountClips(animations, { idle: BREATHING }).ground).toMatchObject({
		idle: ['default'],
		walk: ['walk', 'default']
	});
	const { clips, a } = breathing(project);
	expect(
		resolveLive(a, {
			velocity: { x: 0, y: 0 },
			defaultDirection: 'south',
			riding: true,
			clips,
			items: worn(project)
		}).sequence?.derived
	).toBeUndefined();

	const standing = animations.find(({ id }) => id === 'default')!;
	standing.cells = 2;
	standing.frames = [0, 1].map((cell) => ({ cell, ms: 100 }));
	expect(canBreathe(animations)).toBe(false);
	expect(liveClips(animations, { idle: BREATHING }).idle).toEqual(['idle', 'default']);
	expect(deriveClip(project, BREATHING)).toBeUndefined();
});

test('a breath moves a larger canvas and the anchors by the body’s rows', async () => {
	const project = await character();
	const { rig } = project.manifest;
	rig.anchors = {
		head: { default: { south: [[32, 20]] } },
		hand_r: { default: { south: [[22, 36]] } },
		foot_r: { default: { south: [[28, 58]] } }
	} as typeof rig.anchors;
	const sword = project.manifest.items.find(({ id }) => id === 'sword_steel')!;
	expect(layerFrame(project.manifest.rig, sword.layers[0])).toMatchObject({ y: 82, h: 100 });
	const { waist } = deriveClip(project, BREATHING)!.breath!.south!;
	const { project: out } = await addDerivedClips(project, [deriveClip(project, BREATHING)!]);
	const heights = (joint: 'head' | 'hand_r' | 'foot_r') =>
		out.manifest.rig.anchors![joint]!['standing-breathing'].south!.map((point) => point![1]);
	expect(heights('head')).toEqual([20, 20, 21, 21]);
	expect(heights('hand_r')).toEqual([36, 37, 37, 36]);
	expect(heights('foot_r')).toEqual([58, 58, 58, 58]);
	const moved = out.manifest.items.find(({ id }) => id === 'sword_steel')!;
	for (const [index, layer] of moved.layers.entries()) {
		const [standing, , low] = layer.cells!['standing-breathing'].south!;
		if (!standing || !low) continue;
		const before = out.images.get(standing)!,
			after = out.images.get(low)!;
		const fold = waist + 82 - project.manifest.rig.pivot.y;
		expect(Buffer.compare(rows(after, 1, fold), rows(before, 0, fold - 1))).toBe(0);
		expect(Buffer.compare(rows(after, fold + 1, 100), rows(before, fold + 1, 100))).toBe(0);
		expect(sword.layers[index].cells!['standing-breathing']).toBeUndefined();
	}
});
