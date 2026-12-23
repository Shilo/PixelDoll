import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import { experience } from '../../src/studio/experience/state.svelte.ts';
import {
	activeRiderPose,
	mountAtDefaults,
	resetMount,
	riderPoseOptions,
	setMountLegs,
	setShowMount,
	setFlying,
	setStowedPreference,
	syncRiderPose
} from '../../src/studio/experience/riderPose.ts';
import { readMountPreferences } from '../../src/studio/experience/mountStorage.ts';

// The experience module is a Svelte rune module; plain state is enough for this logic.
vi.hoisted(() => Object.assign(globalThis, { $state: <T>(value: T) => value }));

const manifest = {
	rig: {
		baseItem: 'base',
		directions: [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }, { id: 'south' }],
		animations: [
			{ id: 'default', kind: 'state', cells: 1, loop: false, frames: [{ cell: 0, ms: 100 }] },
			{
				id: 'walk',
				cells: 2,
				loop: true,
				frames: [
					{ cell: 0, ms: 100 },
					{ cell: 1, ms: 100 }
				]
			},
			{
				id: 'partial',
				cells: 2,
				loop: true,
				frames: [
					{ cell: 0, ms: 100 },
					{ cell: 1, ms: 100 }
				]
			},
			{ id: 'riding', kind: 'state', cells: 1, loop: false, frames: [{ cell: 0, ms: 100 }] },
			{ id: 'half', kind: 'state', cells: 1, loop: false, frames: [{ cell: 0, ms: 100 }] }
		]
	},
	items: [
		{
			id: 'base',
			layers: [
				{
					cells: {
						default: { east: ['sha256:a'], south: ['sha256:a'] },
						walk: { east: ['sha256:w', 'sha256:w2'], south: ['sha256:w', 'sha256:w2'] },
						partial: { east: ['sha256:p'] },
						riding: { east: ['sha256:b'], south: ['sha256:c'] },
						half: { east: ['sha256:d'] }
					}
				}
			]
		}
	]
} as unknown as Manifest;

const riding = (ridingPose: string): Manifest => ({ ...manifest, play: { ridingPose } });

describe('rider pose', () => {
	beforeEach(() => {
		experience.mountShown = false;
		experience.riderPoseReplaced = null;
	});

	test('offers saved States and Moves except Standing, with the facings each cannot show completely', () => {
		expect(riderPoseOptions(manifest)).toEqual([
			{ id: 'walk', missing: [] },
			{ id: 'partial', missing: ['east', 'west', 'south'] },
			{ id: 'riding', missing: [] },
			{ id: 'half', missing: ['south'] }
		]);
	});

	test('is a clip the character still has', () => {
		expect(activeRiderPose(riding('riding'))).toBe('riding');
		expect(activeRiderPose(manifest)).toBeUndefined();
		// Moves are Riding poses too.
		expect(activeRiderPose(riding('walk'))).toBe('walk');
		// An incomplete State stays chosen so its missing facings are named on stage, not hidden.
		expect(activeRiderPose(riding('half'))).toBe('half');
		expect(activeRiderPose(riding('gone'))).toBeUndefined();
	});

	test('mounting selects the pose in Preview and dismounting restores the earlier selection', () => {
		expect(syncRiderPose('a', riding('riding'), 'walk')).toBe('walk');
		experience.mountShown = true;
		expect(syncRiderPose('a', riding('riding'), 'walk')).toBe('riding');
		experience.mountShown = false;
		expect(syncRiderPose('a', riding('riding'), 'riding')).toBe('walk');
		expect(experience.riderPoseReplaced).toBeNull();
	});

	test('a selection changed while mounted stays after dismounting', () => {
		experience.mountShown = true;
		syncRiderPose('a', riding('riding'), 'walk');
		experience.mountShown = false;
		expect(syncRiderPose('a', riding('riding'), 'default')).toBe('default');
		expect(experience.riderPoseReplaced).toBeNull();
	});

	test('settings persist in this browser, and Reset clears them', () => {
		const store = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => void store.set(key, value)
		});
		expect(setShowMount(true)).toBe(true);
		setMountLegs('both');
		setFlying(true);
		// Stow is saved with the mount's choices, and Mount's resets keep it.
		expect(setStowedPreference(true)).toBe(true);
		expect(experience.stowed).toBe(true);
		expect(readMountPreferences()).toEqual({
			show: true,
			legs: 'both',
			stowed: true,
			flying: true
		});
		expect(mountAtDefaults()).toBe(false);
		resetMount();
		expect(mountAtDefaults()).toBe(true);
		// Flying alone also counts, since Reset turns it off.
		setFlying(true);
		expect(mountAtDefaults()).toBe(false);
		resetMount();
		expect(readMountPreferences()).toEqual({
			show: false,
			legs: 'far',
			stowed: true,
			flying: false
		});
		setStowedPreference(false);
		expect(experience.stowed).toBe(false);
		// Unreadable or tampered data falls back to the defaults field by field.
		store.set('pixeldoll.mount', '{"show":"yes","legs":"left","stowed":"yes"}');
		expect(readMountPreferences()).toEqual({
			show: false,
			legs: 'far',
			stowed: false,
			flying: false
		});
		// So does data saved before a field existed, or with the poses it held before characters did.
		store.set(
			'pixeldoll.mount',
			'{"show":true,"legs":"both","poses":{"a":"riding"},"flying":true}'
		);
		expect(readMountPreferences()).toEqual({
			show: true,
			legs: 'both',
			stowed: false,
			flying: true
		});
		store.set('pixeldoll.mount', 'not json');
		expect(readMountPreferences()).toEqual({
			show: false,
			legs: 'far',
			stowed: false,
			flying: false
		});
		// Another tab's choice survives this tab's change.
		store.set('pixeldoll.mount', JSON.stringify({ ...readMountPreferences(), legs: 'both' }));
		setShowMount(true);
		expect(readMountPreferences()).toMatchObject({ show: true, legs: 'both' });
		resetMount();
		// A refused save still applies, and the next change builds on it rather than on older storage.
		const setItem = (key: string, value: string) => void store.set(key, value);
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: () => {
				throw new Error('blocked');
			}
		});
		expect(setShowMount(true)).toBe(false);
		expect(setStowedPreference(true)).toBe(false);
		expect(experience.stowed).toBe(true);
		vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem });
		expect(setMountLegs('none')).toBe(true);
		expect(readMountPreferences()).toMatchObject({ show: true, legs: 'none', stowed: true });
		setStowedPreference(false);
		vi.unstubAllGlobals();
	});
});
