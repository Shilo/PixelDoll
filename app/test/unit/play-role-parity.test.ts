// Play mode and every exported runtime pick a Play mode action's clip and facing with the same shared code
// (runtime/facing.js). These checks hold Studio's choices and the exported runtime's choices equal on characters with
// art missing in assorted facings, and pin the facing rules themselves.
import { expect, test } from 'vitest';
import { exportFiles } from '../../src/lib/export/export.ts';
import {
	FACING_VECTORS,
	nearestFacing,
	resolveRole,
	roleFacing
} from '../../src/lib/runtime/facing.js';
import type { DirectionName, Manifest, Project } from '../../src/lib/store/manifest.ts';
import { attackSector, resolveAttack } from '../../src/studio/experience/attack.ts';
import { liveClips } from '../../src/studio/experience/liveRoles.ts';
import {
	buildPresentation,
	resolveLive,
	roleCandidates,
	withDerivedClips,
	type Presentation
} from '../../src/studio/experience/presentation.ts';
import { folderExportFixture } from './export-folder-fixture.ts';
import { experience } from '../../src/studio/experience/state.svelte.ts';
import { exportPlayRoles } from '../../src/studio/experience/liveViews.ts';
import { vi } from 'vitest';

vi.hoisted(() => Object.assign(globalThis, { $state: <T>(value: T) => value }));

const COMPASS = Object.keys(FACING_VECTORS) as DirectionName[];
const vector = (id: string) => FACING_VECTORS[id as keyof typeof FACING_VECTORS];

test('facings turn to the nearest art and settle exact ties on the current facing, then a side view', () => {
	// Two-direction art: north keeps the side shown now; with nothing shown it faces east.
	expect(nearestFacing(['east', 'west'], vector('north'), ['west'])).toBe('west');
	expect(nearestFacing(['east', 'west'], vector('north'))).toBe('east');
	expect(nearestFacing(['east', 'west'], vector('north-west'))).toBe('west');
	expect(nearestFacing(['east', 'west'], vector('south-east'), ['west'])).toBe('east');
	// Four-direction art: a diagonal keeps the current one of its two neighbors, else the side view.
	const four = ['south', 'east', 'north', 'west'];
	expect(nearestFacing(four, vector('north-east'))).toBe('east');
	expect(nearestFacing(four, vector('north-west'))).toBe('west');
	expect(nearestFacing(four, vector('south-west'))).toBe('west');
	expect(nearestFacing(four, vector('north-east'), ['north'])).toBe('north');
	expect(nearestFacing(four, vector('north-east'), ['south', 'north'])).toBe('north');
	// One direction serves every heading; unknown ids and invalid vectors have none.
	expect(nearestFacing(['south'], vector('north'))).toBe('south');
	expect(nearestFacing(['up', 'down'], vector('north'))).toBeNull();
	expect(nearestFacing(four, { x: Number.NaN, y: 0 })).toBeNull();
	// Ids keep their spelling; matching ignores case and hyphens.
	expect(nearestFacing(['SouthEast', 'north'], vector('south-east'))).toBe('SouthEast');
});

test('each action picks its clip and facing with its own rule', () => {
	const candidates = [
		{ clip: 'walk', directions: ['east', 'west'] },
		{ clip: 'idle', directions: ['south', 'east', 'north', 'west'] }
	];
	// A gait walks in the nearest facing within 90 degrees of the character's own facing...
	expect(roleFacing(candidates, 'gait', vector('north'), 'north', ['west'])).toEqual({
		clip: 'walk',
		direction: 'west'
	});
	// ...and falls through to the next clip only when its art all faces away.
	expect(
		roleFacing(
			[{ clip: 'walk', directions: ['north'] }, ...candidates.slice(1)],
			'gait',
			vector('south'),
			'south'
		)
	).toEqual({ clip: 'idle', direction: 'south' });
	// An attack needs art strictly within 90 degrees of the aim.
	expect(roleFacing(candidates, 'attack', vector('north'), null, ['west'])).toEqual({
		clip: 'idle',
		direction: 'north'
	});
	expect(
		roleFacing([{ clip: 'slash', directions: ['east'] }], 'attack', vector('north'), null)
	).toBeNull();
	expect(
		roleFacing([{ clip: 'slash', directions: ['east'] }], 'attack', vector('north-east'), null)
	).toEqual({ clip: 'slash', direction: 'east' });
	// A jump plays only in the exact facing.
	expect(roleFacing(candidates, 'exact', vector('north'), 'north')).toEqual({
		clip: 'idle',
		direction: 'north'
	});
	expect(
		roleFacing([{ clip: 'jump', directions: ['east'] }], 'exact', vector('north'), 'north')
	).toBeNull();
});

test('resolveRole reads export.roles and ignores unknown actions, facings and inherited keys', () => {
	const manifest = {
		rig: { directions: [{ id: 'east' }, { id: 'west' }] },
		export: { roles: { walk: [{ clip: 'walk', directions: ['east', 'west'] }] } }
	} as unknown as Manifest;
	expect(resolveRole(manifest, 'walk', 'north-east')).toEqual({
		clip: 'walk',
		direction: 'east',
		intended: 'east'
	});
	expect(resolveRole(manifest, 'walk', 'north', 'west')).toMatchObject({ direction: 'west' });
	expect(resolveRole(manifest, 'walk', 'nowhere')).toBeNull();
	expect(resolveRole(manifest, 'toString', 'east')).toBeNull();
	expect(resolveRole(manifest, 'jump', 'east')).toBeNull();
	expect(
		resolveRole({ rig: { directions: [] } } as unknown as Manifest, 'walk', 'east')
	).toBeNull();
});

// A small seeded generator keeps failures reproducible.
function random(seed: number) {
	return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

async function character(next: () => number): Promise<Project> {
	const project = await folderExportFixture();
	const { rig, items } = project.manifest;
	const declared = COMPASS.filter(() => next() < 0.6);
	if (!declared.length) declared.push(COMPASS[Math.floor(next() * COMPASS.length)]);
	rig.directions = declared.map((id) => ({ id }));
	const walk = rig.animations.find(({ id }) => id === 'walk')!;
	// Automatic detection finds each action by name.
	for (const id of ['idle', 'run', 'slash', 'jump'])
		rig.animations.push({ ...structuredClone(walk), id, exportId: undefined });
	for (const item of items) {
		const cells = item.layers[0].cells!;
		const [frame] = cells.walk.south!;
		for (const { id } of rig.animations) {
			cells[id] = {};
			// Some clips keep art in most facings, others in few, and some in none.
			const share = [0.9, 0.5, 0.2][Math.floor(next() * 3)];
			for (const direction of declared)
				if (next() < share)
					cells[id]![direction] = Array.from(
						{ length: rig.animations.find((a) => a.id === id)!.cells },
						() => frame
					);
		}
	}
	return project;
}

test('Play mode and the exported runtime pick the same clip and facing for every action', async () => {
	const next = random(20261203);
	let compared = 0;
	experience.liveRoles = {};
	for (let round = 0; round < 60; round++) {
		const project = await character(next);
		const roles = exportPlayRoles('parity', project);
		const result = await exportFiles(project, { engines: ['javascript'], baked: false, roles });
		const file = result.entries.find(({ name }) => name === 'manifest.json');
		expect(file, JSON.stringify(result.errors)).toBeDefined();
		const manifest: Manifest = JSON.parse(new TextDecoder().decode(file!.data));
		const clips = liveClips(project.manifest.rig.animations);
		const a = withDerivedClips(buildPresentation(project), clips);
		// The exported clip a Walk made into an attack or jump ships as (derivedClips.ts addDerivedClips).
		const exported = (clip: string) => clip.replace(/^default~/, 'standing~').replace('~', '-');
		const declared = project.manifest.rig.directions.map(({ id }) => id);
		const studioPick = (p: Presentation) =>
			p.kind === 'animation' ? { clip: p.clip, direction: p.direction } : null;
		const attackPick = (p: ReturnType<typeof resolveAttack>) =>
			'sequence' in p && p.sequence
				? { clip: exported(p.sequence.derived ?? p.sequence.clip), direction: p.sequence.direction }
				: null;
		for (const shown of declared)
			for (const asked of COMPASS) {
				// The facing last asked for differs from the one shown when the art turned the character to a neighbor.
				const intent = declared[Math.floor(next() * declared.length)];
				const previous = { direction: shown, intendedDirection: intent } as Presentation;
				for (const [role, walk] of [
					['walk', clips.walk],
					['run', clips.run]
				] as const) {
					const studio = resolveLive(a, {
						velocity: vector(asked),
						previous,
						defaultDirection: shown,
						clips: { idle: clips.idle, walk }
					});
					const game = resolveRole(manifest, role, asked, shown, intent);
					expect(
						game && { clip: game.clip, direction: game.direction },
						`${role} ${asked} from ${shown} (asked ${intent} before)`
					).toEqual(studioPick(studio));
					// Studio remembers the same intended facing the runtime does.
					if (game && 'kind' in studio && studio.kind === 'animation')
						expect(game.intended).toBe(studio.intendedDirection);
					compared++;
				}
				const idle = resolveLive(a, {
					velocity: { x: 0, y: 0 },
					previous,
					defaultDirection: shown,
					clips
				});
				const resting = resolveRole(manifest, 'idle', shown, shown, intent);
				expect(resting && { clip: resting.clip, direction: resting.direction }).toEqual(
					studioPick(idle)
				);
				const attack = resolveAttack(a, clips, vector(asked), { side: false, facing: shown });
				const hit = resolveRole(manifest, 'attack', asked, shown);
				expect(
					hit && { clip: hit.clip, direction: hit.direction },
					`attack ${asked} from ${shown}`
				).toEqual(attackPick(attack));
				compared += 2;
			}
		// Analog sticks: any angle, including near every sector edge, in screen space for the runtime (y down).
		for (const shown of declared) {
			const intent = declared[Math.floor(next() * declared.length)];
			const previous = { direction: shown, intendedDirection: intent } as Presentation;
			const angles = [
				...Array.from({ length: 6 }, () => next() * 360),
				...Array.from({ length: 4 }, () => Math.floor(next() * 16) * 22.5 + (next() - 0.5))
			];
			for (const degrees of angles) {
				const radians = (degrees * Math.PI) / 180;
				const v = { x: Math.cos(radians) * 0.7, y: Math.sin(radians) * 0.7 };
				const screen = { x: v.x, y: -v.y };
				const studio = resolveLive(a, {
					velocity: v,
					previous,
					defaultDirection: shown,
					clips: { idle: clips.idle, walk: clips.walk }
				});
				const game = resolveRole(manifest, 'walk', screen, shown, intent);
				expect(
					game && { clip: game.clip, direction: game.direction },
					`walk at ${degrees} degrees from ${shown} (asked ${intent} before)`
				).toEqual(studioPick(studio));
				for (const side of [false, true]) {
					const sector = side ? attackSector(v) : 'level';
					const role = sector === 'up' ? 'attackUp' : sector === 'down' ? 'attackDown' : 'attack';
					const studioHit = resolveAttack(a, clips, v, { side, facing: shown });
					const hit = resolveRole(manifest, role, screen, shown, null, side);
					expect(
						hit && { clip: hit.clip, direction: hit.direction },
						`${role} at ${degrees} degrees from ${shown}, side ${side}`
					).toEqual(attackPick(studioHit));
				}
				compared += 3;
			}
			// Standing still and attacking without an aim keep the facing shown.
			const idle = resolveLive(a, { velocity: { x: 0, y: 0 }, previous, clips });
			const resting = resolveRole(manifest, 'idle', { x: 0, y: 0 }, shown, intent);
			expect(resting && { clip: resting.clip, direction: resting.direction }).toEqual(
				studioPick(idle)
			);
			const still = resolveAttack(a, clips, { x: 0, y: 0 }, { side: false, facing: shown });
			const hit = resolveRole(manifest, 'attack', { x: 0, y: 0 }, shown);
			expect(hit && { clip: hit.clip, direction: hit.direction }).toEqual(attackPick(still));
			compared += 2;
		}
		for (const shown of declared) {
			const leap = roleFacing(roleCandidates(a, clips.jump), 'exact', vector(shown), shown);
			const jump = resolveRole(manifest, 'jump', shown);
			expect(jump && { clip: jump.clip, direction: jump.direction }).toEqual(
				leap && { ...leap, clip: exported(leap.clip) }
			);
			compared++;
		}
	}
	expect(compared).toBeGreaterThan(8000);
}, 120_000);
