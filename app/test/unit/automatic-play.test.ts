// The Play mode settings label names what Automatic really plays, at every step of the fallback chain (liveRoles.ts).
import { expect, test } from 'vitest';
import { parseDerivedClipId } from '../../src/lib/rig/derivedClips.ts';
import type { RigAnimation } from '../../src/lib/store/manifest.ts';
import { automaticPlay } from '../../src/studio/experience/automaticPlay.ts';
import { liveClips } from '../../src/studio/experience/liveRoles.ts';

const clip = (id: string, kind?: 'state'): RigAnimation =>
	({ id, kind, cells: 1, loop: !kind, frames: [{ cell: 0, ms: 100 }] }) as RigAnimation;
const ROLES = ['idle', 'walk', 'run', 'jump', 'attack'] as const;

/** Each role's Automatic play for a character with `ids`, all with art unless listed in `artless`. */
function plays(ids: string[], artless: string[] = []) {
	const animations = [clip('default', 'state'), ...ids.map((id) => clip(id))];
	const clips = liveClips(animations);
	const art = (id: string) => !artless.includes(id) && animations.some((a) => a.id === id);
	// A made attack or jump plays wherever its source has art (withDerivedClips).
	const playable = (id: string) => art(parseDerivedClipId(id)?.source ?? id);
	return Object.fromEntries(ROLES.map((role) => [role, automaticPlay(clips, role, playable)]));
}

test('every fallback step, from Standing alone up to a character with every action', () => {
	// Standing only: gaits show Standing; Attack and Jump hold the pose (Standing is never made into one).
	expect(plays([])).toEqual({
		idle: { kind: 'clip', clip: 'default' },
		walk: { kind: 'clip', clip: 'default' },
		run: { kind: 'clip', clip: 'default' },
		jump: { kind: 'hold' },
		attack: { kind: 'hold' }
	});
	// + Idle: everything falls back to it.
	expect(plays(['idle_breathing'])).toEqual({
		idle: { kind: 'clip', clip: 'idle_breathing' },
		walk: { kind: 'clip', clip: 'idle_breathing' },
		run: { kind: 'clip', clip: 'idle_breathing' },
		jump: { kind: 'made', clip: 'idle_breathing', recipe: 'jump' },
		attack: { kind: 'made', clip: 'idle_breathing', recipe: 'attack' }
	});
	// + Walk: Run sprints with the Walk, faster; Attack and Jump are made from the Walk.
	expect(plays(['idle_breathing', 'walking'])).toEqual({
		idle: { kind: 'clip', clip: 'idle_breathing' },
		walk: { kind: 'clip', clip: 'walking' },
		run: { kind: 'faster', clip: 'walking' },
		jump: { kind: 'made', clip: 'walking', recipe: 'jump' },
		attack: { kind: 'made', clip: 'walking', recipe: 'attack' }
	});
	// + Run: Attack and Jump are made from the Run first.
	const gaits = ['idle_breathing', 'walking', 'running'];
	expect(plays(gaits)).toMatchObject({
		run: { kind: 'clip', clip: 'running' },
		jump: { kind: 'made', clip: 'running', recipe: 'jump' },
		attack: { kind: 'made', clip: 'running', recipe: 'attack' }
	});
	// + Jump and Attack of its own.
	expect(plays([...gaits, 'big-leap', 'cross_punch'])).toMatchObject({
		jump: { kind: 'clip', clip: 'big-leap' },
		attack: { kind: 'clip', clip: 'cross_punch' }
	});
});

test('a clip with no art is skipped, as Play mode skips it', () => {
	// The Run has no art yet: Run sprints with the Walk, and Attack is made from the Walk.
	expect(plays(['walking', 'running'], ['running'])).toMatchObject({
		run: { kind: 'faster', clip: 'walking' },
		attack: { kind: 'made', clip: 'walking', recipe: 'attack' }
	});
	// No art at all, not even Standing: gaits stand still, Attack and Jump hold.
	expect(plays(['walking'], ['default', 'walking'])).toEqual({
		idle: { kind: 'still' },
		walk: { kind: 'still' },
		run: { kind: 'still' },
		jump: { kind: 'hold' },
		attack: { kind: 'hold' }
	});
	// Without a Walk, Run falls back to Idle, which Play mode does not speed up.
	expect(plays(['idle_breathing']).run).toEqual({ kind: 'clip', clip: 'idle_breathing' });
});
