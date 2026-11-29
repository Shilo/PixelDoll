import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { newCharacterDraft } from '../../src/studio/characterConfig.ts';
import {
	characterPrices,
	lowestCost,
	PICKERS,
	type OptionPrice
} from '../../src/studio/modelPickers.ts';

vi.mock('svelte-whisper', () => ({ t: (key: string) => key, formatNumber: String }));

const en = JSON.parse(readFileSync(new URL('../../src/locales/en.json', import.meta.url), 'utf8'));
const lookup = (key: string) =>
	key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en);

test('every picker recommends exactly one choice and every shown string exists in English', () => {
	for (const [name, picker] of Object.entries(PICKERS)) {
		expect(
			picker.options.filter((option) => option.recommended),
			name
		).toHaveLength(1);
		expect(new Set(picker.options.map((option) => option.id)).size, name).toBe(
			picker.options.length
		);
		for (const key of [
			picker.title,
			...picker.options.flatMap((option) => [option.label, option.detail, option.con])
		])
			expect(typeof lookup(key), key).toBe('string');
	}
});

const priced = (min: number, max = min): OptionPrice => ({ kind: 'priced', min, max });

test('Lowest cost marks only a clearly cheaper choice for the same job, never a guess', () => {
	const ids = ['a', 'b', 'c'] as const;
	// Independent estimates must not overlap at all.
	expect(lowestCost({ a: priced(10, 25), b: priced(5, 9), c: priced(1) }, ids)).toBe('c');
	expect(
		lowestCost({ a: priced(10, 25), b: priced(5, 9), c: priced(9, 12) }, ['a', 'b', 'c'])
	).toBe(undefined);
	// Ranges that widen for the same possible extras compare end to end.
	expect(lowestCost({ a: priced(2, 3), b: priced(1, 2), c: priced(13, 26) }, ids, true)).toBe('b');
	expect(lowestCost({ a: priced(2, 3), b: priced(1, 2), c: priced(13, 26) }, ids)).toBeUndefined();
	expect(lowestCost({ a: priced(1, 9), b: priced(2, 3) }, ['a', 'b'], true)).toBeUndefined();
	// Character tops round up to 5 like the Create button, so they may tie.
	expect(lowestCost({ a: priced(2, 5), b: priced(1, 5), c: priced(13, 30) }, ids, true)).toBe('b');
	// A tie, or a missing, pending or unknown price, shows no badge.
	expect(lowestCost({ a: priced(1), b: priced(1), c: priced(5) }, ids)).toBeUndefined();
	expect(lowestCost({ a: priced(1), b: { kind: 'pending' }, c: priced(5) }, ids)).toBeUndefined();
	expect(lowestCost({ a: priced(1), c: priced(5) }, ids)).toBeUndefined();
	// A choice this draft does not fit, or the job cannot take, is left out; one choice has nothing to beat.
	expect(lowestCost({ a: { kind: 'unfit' }, b: priced(5), c: priced(9) }, ids)).toBe('b');
	expect(lowestCost({ a: priced(1), b: priced(5) }, ['b'])).toBeUndefined();
});

test('a character model the draft size does not fit is never priced as the cheapest', () => {
	const draft = { ...newCharacterDraft(), body: 192, auto: true };
	const prices = characterPrices(draft);
	// Standard draws up to 128 px and Pro up to 168 px, so at 192 px neither can make this character.
	expect(prices.standard.kind).toBe('unfit');
	expect(prices.pro.kind).toBe('unfit');
	expect(prices.v3.kind).toBe('priced');
	// The cost estimate fits the size to the chosen model, so it prices every model.
	expect(characterPrices(draft, true).standard.kind).toBe('priced');
	expect(lowestCost(prices, ['v3', 'pro', 'pro-flash', 'standard'], true)).toBe('v3');
});
