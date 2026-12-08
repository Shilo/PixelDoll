import { describe, expect, it } from 'vitest';
import {
	emptyLiveToasts,
	LIVE_TOAST,
	nextLiveToastWake,
	nextLiveToasts
} from '../../src/studio/experience/liveToasts.ts';

const texts = (state: ReturnType<typeof emptyLiveToasts>) => state.shown.map((toast) => toast.text);

describe('live toasts', () => {
	it('shows a message when it first comes up, for the set time', () => {
		const shown = nextLiveToasts(emptyLiveToasts(), ['Leg hiding unavailable'], 1000);
		expect(shown.shown).toEqual([
			{ text: 'Leg hiding unavailable', expires: 1000 + LIVE_TOAST.duration }
		]);
		expect(nextLiveToastWake(shown, 2000)).toBe(LIVE_TOAST.duration - 1000);
		const gone = nextLiveToasts(shown, ['Leg hiding unavailable'], 1000 + LIVE_TOAST.duration);
		expect(gone.shown).toEqual([]);
		expect(nextLiveToastWake(gone, 9000)).toBeNull();
	});

	it('fades on time whether or not its message is still reported', () => {
		const shown = nextLiveToasts(emptyLiveToasts(), ['No attack set'], 0);
		const reportEnded = nextLiveToasts(shown, [], 100);
		expect(texts(reportEnded)).toEqual(['No attack set']);
		expect(texts(nextLiveToasts(reportEnded, [], LIVE_TOAST.duration))).toEqual([]);
	});

	it('never shows the same message twice in one state', () => {
		let state = nextLiveToasts(emptyLiveToasts(), ['No attack set'], 0);
		state = nextLiveToasts(state, [], 100);
		state = nextLiveToasts(state, ['No attack set'], 200);
		expect(state.shown).toHaveLength(1);
		state = nextLiveToasts(state, [], LIVE_TOAST.duration);
		state = nextLiveToasts(state, ['No attack set'], LIVE_TOAST.duration + 60_000);
		expect(state.shown).toEqual([]);
		// A fresh state, as for another character or view, shows it again.
		expect(texts(nextLiveToasts(emptyLiveToasts(), ['No attack set'], 0))).toEqual([
			'No attack set'
		]);
	});

	it('shows a changed message as a new one', () => {
		let state = nextLiveToasts(emptyLiveToasts(), ['1 item hidden: missing Walk'], 0);
		state = nextLiveToasts(state, ['2 items hidden: missing Walk'], 100);
		expect(texts(state)).toEqual(['1 item hidden: missing Walk', '2 items hidden: missing Walk']);
	});

	it('stacks newest last and keeps at most three', () => {
		let state = nextLiveToasts(emptyLiveToasts(), ['a', 'b'], 0);
		state = nextLiveToasts(state, ['c'], 10);
		state = nextLiveToasts(state, ['d', 'd'], 20);
		expect(texts(state)).toEqual(['b', 'c', 'd']);
		expect(LIVE_TOAST.max).toBe(3);
		// A message dropped for room counts as shown.
		expect(nextLiveToasts(state, ['a'], 30)).toBe(state);
	});

	it('returns the same state when nothing changes', () => {
		const state = nextLiveToasts(emptyLiveToasts(), ['a'], 0);
		expect(nextLiveToasts(state, ['a'], 100)).toBe(state);
		expect(nextLiveToasts(state, [], 100)).toBe(state);
		const empty = emptyLiveToasts();
		expect(nextLiveToasts(empty, [], 0)).toBe(empty);
	});
});
