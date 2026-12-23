import { beforeEach, describe, expect, test, vi } from 'vitest';
import { skeletonCatalogs } from '../../src/lib/pixellab/motionCatalog.ts';
import type { RigAnimation } from '../../src/lib/store/manifest.ts';
import { describedAction, moveActions } from '../../src/studio/moveActions.ts';
import { automaticClip, liveClips } from '../../src/studio/experience/liveRoles.ts';
import { livePreferences, parseLivePreferences } from '../../src/studio/experience/liveSettings.ts';
import {
	chooseLiveRole,
	chooseLiveLayering,
	currentLiveLayering,
	forgetLiveChoices,
	liveViewsAtDefaults,
	resetLiveViews
} from '../../src/studio/experience/liveViews.ts';
import { experience } from '../../src/studio/experience/state.svelte.ts';

// The experience module is a Svelte rune module; plain state is enough for this logic.
vi.hoisted(() => Object.assign(globalThis, { $state: <T>(value: T) => value }));

const clip = (id: string, kind?: 'state'): RigAnimation =>
	({ id, kind, cells: 1, loop: !kind, frames: [{ cell: 0, ms: 100 }] }) as RigAnimation;

describe('Live views roles', () => {
	test('Automatic prefers the exact ID, then the first Move whose ID names the role', () => {
		const animations = [
			clip('default', 'state'),
			clip('jump-pose', 'state'),
			clip('walk-cycle'),
			clip('cross-punch'),
			clip('sword-slash'),
			clip('big-leap')
		];
		expect(automaticClip(animations, 'walk')).toBe('walk-cycle');
		expect(automaticClip([...animations, clip('walk')], 'walk')).toBe('walk');
		expect(automaticClip(animations, 'attack')).toBe('cross-punch');
		// Moves come before States.
		expect(automaticClip(animations, 'jump')).toBe('big-leap');
		expect(automaticClip([...animations, clip('attack')], 'attack')).toBe('attack');
		expect(automaticClip([clip('rune-blast')], 'jump')).toBeUndefined();
		expect(automaticClip([clip('attack', 'state')], 'attack')).toBe('attack');
		expect(automaticClip(animations, 'attackUp')).toBeUndefined();
		// Run names a sustained gait only: a dash is a burst, not a sprint.
		expect(automaticClip([clip('dash'), clip('sprint-loop')], 'run')).toBe('sprint-loop');
		expect(automaticClip([clip('dash')], 'run')).toBeUndefined();
	});

	test('Automatic reads common move names and display names for every role', () => {
		const animations = [
			clip('default', 'state'),
			clip('walk_attack'),
			clip('idle_breathing'),
			clip('running'),
			clip('cross_punch'),
			clip('walking'),
			{ ...clip('thrust-the'), name: 'Slash 2' },
			{ ...clip('move-3'), name: 'Jumping' }
		];
		expect(liveClips(animations)).toMatchObject({
			idle: ['idle_breathing', 'default'],
			// A combined move never stands in for the gait.
			walk: ['walking', 'idle_breathing', 'default'],
			run: ['running', 'walking', 'idle_breathing', 'default'],
			// Attack and Jump: their own clip, then Run's chain, each clip made into one.
			attack: ['walk_attack', 'running~attack', 'walking~attack', 'idle_breathing~attack'],
			jump: ['move-3', 'running~jump', 'walking~jump', 'idle_breathing~jump']
		});
		expect(automaticClip([clip('IdleLoop'), clip('StrollSlow')], 'walk')).toBe('StrollSlow');
		expect(automaticClip([clip('IdleLoop')], 'idle')).toBe('IdleLoop');
		expect(automaticClip([{ ...clip('fast'), name: 'Sword thrust' }], 'attack')).toBe('fast');
		// Role words match as prefixes; stab matches whole so "stable" never attacks.
		expect(automaticClip([clip('walkcycle'), clip('idleloop')], 'walk')).toBe('walkcycle');
		expect(automaticClip([clip('runner_loop')], 'run')).toBe('runner_loop');
		expect(automaticClip([clip('stable'), clip('Attacks')], 'attack')).toBe('Attacks');
		expect(automaticClip([clip('hopping'), clip('casting')], 'jump')).toBe('hopping');
		expect(automaticClip([clip('idly_sway')], 'idle')).toBe('idly_sway');
		// Moves come first; States are then searched the same way, exact ID before words.
		expect(automaticClip([clip('walk', 'state'), clip('walking')], 'walk')).toBe('walking');
		expect(automaticClip([clip('walk', 'state')], 'walk')).toBe('walk');
		expect(automaticClip([clip('walk_pose', 'state')], 'walk')).toBe('walk_pose');
		expect(automaticClip([clip('jump-pose', 'state'), clip('jump', 'state')], 'jump')).toBe('jump');
		expect(automaticClip([clip('default', 'state')], 'idle')).toBeUndefined();
	});

	test('An animal’s bite, claw swipe, pounce or rear up plays as its Attack', () => {
		for (const id of ['bite', 'claw-swipe', 'pounce', 'rear-up'])
			expect(automaticClip([clip('walk'), clip(id)], 'attack')).toBe(id);
		expect(automaticClip([{ ...clip('move-4'), name: 'Rearing up' }], 'attack')).toBe('move-4');
		// The animal's own Attack and the character's order still decide.
		expect(automaticClip([clip('bite'), clip('attack')], 'attack')).toBe('attack');
		expect(automaticClip([clip('hind-kick'), clip('bite')], 'attack')).toBe('hind-kick');
		// "Rear" is also a view, so on its own it neither attacks nor stops a walk from being one.
		expect(automaticClip([clip('walk-rear')], 'attack')).toBeUndefined();
		expect(automaticClip([clip('walk-rear')], 'walk')).toBe('walk-rear');
		expect(automaticClip([clip('bite'), clip('pounce'), clip('rear-up')], 'jump')).toBeUndefined();
	});

	test('Every PixelLab attack preset plays as Attack, and no other preset does', () => {
		for (const [id, , group] of Object.values(skeletonCatalogs).flat()) {
			// A growl is a warning, not an attack.
			const attacks = group === 'combat' && id !== 'angry';
			expect(automaticClip([clip(id)], 'attack'), id).toBe(attacks ? id : undefined);
			if (attacks) expect(automaticClip([clip(id)], 'run'), id).toBeUndefined();
		}
		// People name their own: receiving a blow is no attack, and taking a swing is one.
		expect(automaticClip([clip('taking-a-punch'), clip('thrown-back')], 'attack')).toBeUndefined();
		expect(automaticClip([clip('taking-a-swing')], 'attack')).toBe('taking-a-swing');
	});

	test('A renamed move keeps the role of the ready-made action it was made with, after the moves whose name says it', () => {
		const made = (id: string, motion: string) =>
			({ ...clip(id), sources: { south: { route: 'pixminimax', motion } } }) as RigAnimation;
		const charge = made('charge', 'template-action:pixminimax:uppercut');
		expect(automaticClip([clip('walk'), charge], 'attack')).toBe('charge');
		expect(automaticClip([charge, clip('bite')], 'attack')).toBe('bite');
		expect(automaticClip([made('dash', 'managed-skeleton-v3:running-8-frames')], 'run')).toBe(
			'dash'
		);
		// The name still rules a gait out, a blow received is no attack, and a description is not a preset.
		expect(
			automaticClip([made('dash-attack', 'managed-skeleton-v3:running-8-frames')], 'run')
		).toBeUndefined();
		expect(
			automaticClip([made('ouch', 'managed-skeleton-v3:taking-punch')], 'attack')
		).toBeUndefined();
		expect(automaticClip([made('wave', 'pixminimax:punch the air')], 'attack')).toBeUndefined();
		// A running slide plays once, under its own name and another; a ghost's slide can still be its run.
		expect(automaticClip([clip('running-slide')], 'run')).toBeUndefined();
		expect(
			automaticClip([made('dodge', 'managed-skeleton-v3:running-slide')], 'run')
		).toBeUndefined();
		expect(automaticClip([clip('run-slide')], 'run')).toBe('run-slide');
		// One direction made again with another action does not turn the whole clip into it.
		const running = made('dash', 'managed-skeleton-v3:running-8-frames');
		const mixed = {
			...running,
			sources: { ...running.sources, ...{ east: charge.sources!.south } }
		} as RigAnimation;
		expect(automaticClip([mixed], 'attack')).toBeUndefined();
		const hit = {
			...charge,
			sources: {
				south: { motion: 'managed-skeleton-v3:cross-punch' },
				east: { motion: 'managed-skeleton-v3:taking-punch' }
			}
		} as RigAnimation;
		expect(automaticClip([hit], 'attack')).toBeUndefined();
	});

	test('A renamed animal action keeps its role, with the wording the user added', () => {
		const actions = moveActions(undefined, false);
		const made = (id: string, action: string, wording?: string) => {
			const entry = actions.find((option) => option.id === action)!;
			const motion = `pixminimax:${describedAction(entry, wording)}`;
			return { ...clip(id), sources: { south: { motion } } } as RigAnimation;
		};
		expect(automaticClip([made('charge', 'bite')], 'attack')).toBe('charge');
		expect(automaticClip([made('charge', 'rear-up', 'with a loud neigh')], 'attack')).toBe(
			'charge'
		);
		expect(automaticClip([made('spring', 'jump')], 'jump')).toBe('spring');
		expect(automaticClip([made('ouch', 'hurt')], 'attack')).toBeUndefined();
	});

	test('Idle, Walk and Run end at Standing; Attack and Jump end at the last gait made into one, then hold the pose', () => {
		const animations = [clip('default', 'state'), clip('idle'), clip('punch'), clip('uppercut')];
		const attack = ['punch', 'walk~attack', 'idle~attack'];
		expect(liveClips(animations)).toEqual({
			idle: ['idle', 'default'],
			walk: ['walk', 'idle', 'default'],
			run: ['walk', 'idle', 'default'],
			attack,
			jump: ['walk~jump', 'idle~jump'],
			attackUp: attack,
			attackDown: attack
		});
		const chosen = liveClips(animations, { idle: 'default', walk: 'idle', attackUp: 'uppercut' });
		expect(chosen.idle).toEqual(['default']);
		expect(chosen.walk).toEqual(['idle', 'default']);
		expect(chosen.run).toEqual(['idle', 'default']);
		expect(liveClips([...animations, clip('run')]).run).toEqual(['run', 'walk', 'idle', 'default']);
		expect(chosen.attackUp).toEqual(['uppercut', 'punch', 'idle~attack']);
		// A trashed or deleted clip plays Automatic until it exists again.
		expect(liveClips(animations, { attack: 'gone' }).attack).toEqual(attack);
		// Without an attack, jump or run clip, both play Walk's chain made into one.
		expect(liveClips([clip('default', 'state'), clip('walking')])).toMatchObject({
			attack: ['walking~attack', 'idle~attack'],
			jump: ['walking~jump', 'idle~jump']
		});
	});
});

describe('Live views settings', () => {
	const store = new Map<string, string>();
	beforeEach(() => {
		store.clear();
		experience.liveRoles = {};
		experience.liveLayering = {};
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => void store.set(key, value)
		});
	});

	test('choices persist per character, Automatic removes one, and Reset clears the page or all', () => {
		expect(chooseLiveRole('a', 'attack', 'punch')).toBe(true);
		chooseLiveRole('a', 'jump', 'hop');
		chooseLiveRole('b', 'idle', 'rest');
		chooseLiveRole('a', 'jump', '');
		expect(livePreferences.read()).toEqual({
			roles: { a: { attack: 'punch' }, b: { idle: 'rest' } }
		});
		expect(experience.liveRoles).toEqual(livePreferences.read().roles);
		expect(liveViewsAtDefaults('a')).toBe(false);
		resetLiveViews('a');
		expect(liveViewsAtDefaults('a')).toBe(true);
		expect(livePreferences.read().roles).toEqual({ b: { idle: 'rest' } });
		resetLiveViews(null);
		expect(livePreferences.read().roles).toEqual({});
	});

	test('a permanently deleted clip or character forgets only its own choices, keeping other tabs’ saves', () => {
		chooseLiveRole('a', 'attack', 'punch');
		// Another tab saves a choice this tab has not seen yet.
		store.set(
			'pixeldoll.liveViews',
			JSON.stringify({
				roles: { a: { attack: 'punch', jump: 'punch', idle: 'rest' }, b: { walk: 'x' } }
			})
		);
		forgetLiveChoices('a', 'punch');
		expect(livePreferences.read().roles).toEqual({ a: { idle: 'rest' }, b: { walk: 'x' } });
		forgetLiveChoices('b');
		expect(livePreferences.read().roles).toEqual({ a: { idle: 'rest' } });
	});

	test('a refused save still applies here and later changes build on it', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => null,
			setItem: () => {
				throw new Error('quota');
			}
		});
		expect(chooseLiveRole('a', 'attack', 'punch')).toBe(false);
		expect(chooseLiveRole('a', 'jump', 'hop')).toBe(false);
		expect(experience.liveRoles).toEqual({ a: { attack: 'punch', jump: 'hop' } });
	});

	test('layering defaults on and preserves the clamped waist across role changes', () => {
		expect(currentLiveLayering('a')).toEqual({ on: true, waist: 0 });
		expect(chooseLiveLayering('a', { on: false, waist: 9 })).toBe(true);
		chooseLiveRole('a', 'attack', 'punch');
		expect(livePreferences.read().layering).toEqual({ a: { on: false, waist: 4 } });
		expect(
			parseLivePreferences('{"layering":{"b":{"on":false,"waist":"2"},"c":{"waist":-9}}}').layering
		).toEqual({ b: { on: false, waist: 0 }, c: { on: true, waist: -4 } });
		resetLiveViews('a');
		expect(currentLiveLayering('a')).toEqual({ on: true, waist: 0 });
	});

	test('tampered data keeps every valid character and role', () => {
		expect(
			parseLivePreferences(
				JSON.stringify({
					roles: {
						a: { attack: 'punch', fly: 'soar', swim: 'x', jump: 3, idle: '' },
						b: 'walk',
						c: []
					}
				})
			)
		).toEqual({ roles: { a: { attack: 'punch', fly: 'soar' } } });
		expect(parseLivePreferences('not json')).toEqual({ roles: {} });
	});
});

describe('preference store', () => {
	test('follows other tabs only for its own key or a cleared store', () => {
		let listener: ((event: StorageEvent) => void) | undefined;
		const storage = { getItem: () => null, setItem: () => {} };
		vi.stubGlobal('localStorage', storage);
		vi.stubGlobal('addEventListener', (_: string, fn: typeof listener) => (listener = fn));
		vi.stubGlobal('removeEventListener', () => (listener = undefined));
		const changed = vi.fn();
		const stop = livePreferences.watch(changed);
		const event = (key: string | null, storageArea: unknown = storage) =>
			listener!({ key, storageArea } as unknown as StorageEvent);
		event('pixeldoll.mount');
		event('pixeldoll.liveViews', {});
		expect(changed).not.toHaveBeenCalled();
		event('pixeldoll.liveViews');
		event(null);
		expect(changed).toHaveBeenCalledTimes(2);
		stop();
		expect(listener).toBeUndefined();
		vi.unstubAllGlobals();
	});
});
