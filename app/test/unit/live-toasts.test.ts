import { expect, test } from 'vitest';
import {
	LIVE_TOAST,
	emptyLiveToasts,
	nextLiveToastWake,
	nextLiveToasts,
	type LiveToastSpec
} from '../../src/studio/experience/liveToasts.ts';

const note = (key: string, extra: Partial<LiveToastSpec<string>> = {}): LiveToastSpec<string> => ({
	key,
	text: key,
	tone: 'info',
	...extra
});
const keys = (state: { shown: readonly { key: string }[] }) =>
	state.shown.map((toast) => toast.key);

test('a condition shows once for its time, stays after it ends, and does not follow every step', () => {
	let state = nextLiveToasts(emptyLiveToasts<string>(), [note('hidden')], 0);
	expect(keys(state)).toEqual(['hidden']);
	// Unchanged input keeps the same state, so the stage can report every frame for free.
	expect(nextLiveToasts(state, [note('hidden')], 100)).toBe(state);
	// The player stops: a timed row stays readable.
	state = nextLiveToasts(state, [], 1000);
	expect(keys(state)).toEqual(['hidden']);
	expect(nextLiveToastWake(state, 1000)).toBe(LIVE_TOAST.duration - 1000);
	// Walking on within the cooldown does not show it again.
	state = nextLiveToasts(state, [note('hidden')], 2000);
	state = nextLiveToasts(state, [note('hidden')], LIVE_TOAST.duration);
	expect(keys(state)).toEqual([]);
	state = nextLiveToasts(state, [], 6000);
	state = nextLiveToasts(state, [note('hidden')], 7000);
	expect(keys(state)).toEqual([]);
	// A condition that stays on never repeats, even after the cooldown.
	state = nextLiveToasts(state, [note('hidden')], LIVE_TOAST.cooldown + 10);
	expect(keys(state)).toEqual([]);
	// Ending and starting again after the cooldown shows it again.
	state = nextLiveToasts(state, [], LIVE_TOAST.cooldown + 20);
	state = nextLiveToasts(state, [note('hidden')], LIVE_TOAST.cooldown + 30);
	expect(keys(state)).toEqual(['hidden']);
});

test('rows with an action stay longer and never expire while paused', () => {
	let state = nextLiveToasts(emptyLiveToasts<string>(), [note('fit', { action: 'fit' })], 0);
	expect(nextLiveToastWake(state, 0)).toBe(LIVE_TOAST.actionDuration);
	state = nextLiveToasts(state, [], LIVE_TOAST.actionDuration + 500, true);
	expect(keys(state)).toEqual(['fit']);
	// The pause ends: a short grace, then it leaves.
	const at = LIVE_TOAST.actionDuration + 600;
	state = nextLiveToasts(state, [], at);
	expect(keys(state)).toEqual(['fit']);
	expect(nextLiveToasts(state, [], at + LIVE_TOAST.grace).shown).toEqual([]);
});

test('while rows leave with their condition, held errors stay without a timer, and text updates in place', () => {
	let state = nextLiveToasts(
		emptyLiveToasts<string>(),
		[
			note('loading', { life: 'while', busy: true }),
			note('error', { life: 'hold', tone: 'danger' })
		],
		0
	);
	state = nextLiveToasts(
		state,
		[
			{ ...note('loading', { life: 'while', busy: true }), text: 'Hat loading: North' },
			note('error', { life: 'hold', tone: 'danger' })
		],
		100
	);
	expect(state.shown.map((toast) => toast.text)).toEqual(['Hat loading: North', 'error']);
	expect(state.shown[0].expires).toBe(LIVE_TOAST.duration);
	state = nextLiveToasts(state, [note('error', { life: 'hold', tone: 'danger' })], 200);
	expect(keys(state)).toEqual(['error']);
	expect(nextLiveToastWake(state, 200)).toBeNull();
	expect(keys(nextLiveToasts(state, [note('error', { life: 'hold' })], 1e9))).toEqual(['error']);
	expect(keys(nextLiveToasts(state, [], 300))).toEqual([]);
});

test('the stack keeps the newest rows at the bottom and drops the oldest timed row past the limit', () => {
	let state = nextLiveToasts(
		emptyLiveToasts<string>(),
		[note('error', { life: 'hold', tone: 'danger' }), note('a')],
		0
	);
	state = nextLiveToasts(state, [note('error', { life: 'hold' }), note('a'), note('b')], 10);
	state = nextLiveToasts(
		state,
		[note('error', { life: 'hold' }), note('a'), note('b'), note('c')],
		20
	);
	expect(keys(state)).toEqual(['error', 'b', 'c']);
});

test('a repeatable row with no cooldown shows each time its condition starts again', () => {
	const attack = note('attack', { cooldown: 0, duration: 4000 });
	let state = nextLiveToasts(emptyLiveToasts<string>(), [attack], 0);
	state = nextLiveToasts(state, [], 4000);
	expect(keys(state)).toEqual([]);
	state = nextLiveToasts(state, [attack], 4100);
	expect(keys(state)).toEqual(['attack']);
});

test('progress stays until it ends, outlasts timed rows past the limit, and every new load shows', () => {
	const loading = note('loading', { life: 'while', busy: true, duration: Infinity, cooldown: 0 });
	let state = nextLiveToasts(emptyLiveToasts<string>(), [loading], 0);
	state = nextLiveToasts(state, [loading, note('a'), note('b'), note('c')], 10);
	expect(keys(state)).toEqual(['loading', 'b', 'c']);
	expect(keys(nextLiveToasts(state, [loading], 1e9))).toEqual(['loading']);
	state = nextLiveToasts(state, [], 20);
	expect(keys(state)).toEqual(['b', 'c']);
	expect(keys(nextLiveToasts(state, [loading], 30))).toEqual(['b', 'c', 'loading']);
});

test('a condition that starts again while it holds shows again and restarts its time', () => {
	const attack = (since: number) => note('attack', { duration: 4000, cooldown: 0, since });
	let state = nextLiveToasts(emptyLiveToasts<string>(), [attack(4000)], 0);
	// A second refusal at 3s keeps the row for another 4s.
	state = nextLiveToasts(state, [attack(7000)], 3000);
	expect(nextLiveToasts(state, [attack(7000)], 6000).shown).toHaveLength(1);
	state = nextLiveToasts(state, [attack(7000)], 7000);
	expect(keys(state)).toEqual([]);
	// Still refused, the same refusal does not return; a newer one does.
	expect(keys(nextLiveToasts(state, [attack(7000)], 7100))).toEqual([]);
	expect(keys(nextLiveToasts(state, [attack(11000)], 7100))).toEqual(['attack']);
});
