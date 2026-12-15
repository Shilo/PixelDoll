import { describe, expect, it } from 'vitest';
import {
	emptyStageToasts,
	STAGE_TOAST,
	nextStageToastWake,
	nextStageToasts
} from '../../src/studio/experience/stageToasts.ts';

const texts = (state: ReturnType<typeof emptyStageToasts>) =>
	state.shown.map((toast) => toast.text);

describe('stage toasts', () => {
	it('shows a message when it first comes up, for the set time', () => {
		const shown = nextStageToasts(emptyStageToasts(), ['Leg hiding unavailable'], 1000);
		expect(shown.shown).toEqual([
			{ text: 'Leg hiding unavailable', expires: 1000 + STAGE_TOAST.duration }
		]);
		expect(nextStageToastWake(shown, 2000)).toBe(STAGE_TOAST.duration - 1000);
		const gone = nextStageToasts(shown, ['Leg hiding unavailable'], 1000 + STAGE_TOAST.duration);
		expect(gone.shown).toEqual([]);
		expect(nextStageToastWake(gone, 9000)).toBeNull();
	});

	it('fades on time whether or not its message is still reported', () => {
		const shown = nextStageToasts(emptyStageToasts(), ['No attack set'], 0);
		const reportEnded = nextStageToasts(shown, [], 100);
		expect(texts(reportEnded)).toEqual(['No attack set']);
		expect(texts(nextStageToasts(reportEnded, [], STAGE_TOAST.duration))).toEqual([]);
	});

	it('never shows the same message twice in one state', () => {
		let state = nextStageToasts(emptyStageToasts(), ['No attack set'], 0);
		state = nextStageToasts(state, [], 100);
		state = nextStageToasts(state, ['No attack set'], 200);
		expect(state.shown).toHaveLength(1);
		state = nextStageToasts(state, [], STAGE_TOAST.duration);
		state = nextStageToasts(state, ['No attack set'], STAGE_TOAST.duration + 60_000);
		expect(state.shown).toEqual([]);
		// A fresh state, as for another character or view, shows it again.
		expect(texts(nextStageToasts(emptyStageToasts(), ['No attack set'], 0))).toEqual([
			'No attack set'
		]);
	});

	it('shows a changed message as a new one', () => {
		let state = nextStageToasts(emptyStageToasts(), ['1 item hidden: missing Walk'], 0);
		state = nextStageToasts(state, ['2 items hidden: missing Walk'], 100);
		expect(texts(state)).toEqual(['1 item hidden: missing Walk', '2 items hidden: missing Walk']);
	});

	it('stacks newest last, shows at most three, and the rest wait their turn', () => {
		expect(STAGE_TOAST.max).toBe(3);
		let state = nextStageToasts(emptyStageToasts(), ['a', 'b'], 0);
		state = nextStageToasts(state, ['c'], 10);
		state = nextStageToasts(state, ['d', 'd', 'e'], 20);
		expect(texts(state)).toEqual(['a', 'b', 'c']);
		expect(state.waiting).toEqual(['d', 'e']);
		// Waiting messages count as seen.
		expect(nextStageToasts(state, ['d'], 30)).toBe(state);
		expect(nextStageToastWake(state, 30)).toBe(STAGE_TOAST.duration - 30);
		state = nextStageToasts(state, [], STAGE_TOAST.duration);
		expect(state.shown).toEqual([
			{ text: 'c', expires: 10 + STAGE_TOAST.duration },
			{ text: 'd', expires: 2 * STAGE_TOAST.duration },
			{ text: 'e', expires: 2 * STAGE_TOAST.duration }
		]);
		expect(state.waiting).toEqual([]);
	});

	it('shows a burst in order, all of it', () => {
		let state = nextStageToasts(emptyStageToasts(), ['1', '2', '3', '4', '5'], 0);
		const all: string[] = [];
		for (let now = 0; now <= 3 * STAGE_TOAST.duration; now += 100) {
			state = nextStageToasts(state, [], now);
			for (const toast of state.shown) if (!all.includes(toast.text)) all.push(toast.text);
		}
		expect(all).toEqual(['1', '2', '3', '4', '5']);
	});

	it('returns the same state when nothing changes', () => {
		const state = nextStageToasts(emptyStageToasts(), ['a'], 0);
		expect(nextStageToasts(state, ['a'], 100)).toBe(state);
		expect(nextStageToasts(state, [], 100)).toBe(state);
		const empty = emptyStageToasts();
		expect(nextStageToasts(empty, [], 0)).toBe(empty);
	});
});
