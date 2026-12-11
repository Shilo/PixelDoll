import { describe, expect, test } from 'vitest';
import { currentSection, scrolledToEnd } from '../../src/studio/creation/creationPanel.ts';

describe('creation panel scroll spy', () => {
	const tops = [0, 400, 900];
	test('the current section is the last one whose top reached the page top', () => {
		expect(currentSection(tops, 0, 1200)).toBe(0);
		expect(currentSection(tops, 395, 1200)).toBe(1);
		expect(currentSection(tops, 899, 1200)).toBe(2);
	});
	test('the end of the scroll makes a short last section current', () => {
		expect(currentSection(tops, 700, 700)).toBe(2);
	});
	test('a page that does not scroll keeps its first section current', () => {
		expect(scrolledToEnd(0, 0)).toBe(false);
		expect(currentSection(tops, 0, 0)).toBe(0);
	});
	test('no sections, no current one', () => {
		expect(currentSection([], 0, 0)).toBe(-1);
	});
});
