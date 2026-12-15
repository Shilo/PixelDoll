import { describe, expect, test } from 'vitest';
import { closesPanel, dockTravel, PANEL_DRAG } from '../../src/studio/experience/panelSwipe.ts';
import { SWIPE } from '../../src/studio/experience/swipe.ts';

describe('panel swipe', () => {
	test('travel points toward each dock edge', () => {
		expect(dockTravel('bottom', 5, 30)).toEqual({ along: 30, across: 5 });
		expect(dockTravel('right', 30, 5)).toEqual({ along: 30, across: 5 });
		expect(dockTravel('left', -30, 5)).toEqual({ along: 30, across: 5 });
		expect(dockTravel('left', 30, 5).along).toBe(-30);
	});

	test('a slow release closes only past a third of the panel', () => {
		expect(closesPanel(133, 0, 400)).toBe(false);
		expect(closesPanel(134, 0, 400)).toBe(true);
		expect(closesPanel(200, PANEL_DRAG.fling / 2, 400)).toBe(true);
	});

	test('a fling decides by its direction once it travels a swipe', () => {
		expect(closesPanel(SWIPE.distance, PANEL_DRAG.fling, 400)).toBe(true);
		expect(closesPanel(SWIPE.distance - 1, 10, 400)).toBe(false);
		// Flung back toward its open place, a panel pulled past a third stays open.
		expect(closesPanel(300, -PANEL_DRAG.fling, 400)).toBe(false);
		expect(closesPanel(-90, 10, 400)).toBe(false);
	});
});
