import { expect, test } from 'vitest';
import { nextLiveHidden } from '../../src/studio/experience/liveHidden.ts';

test('live play keeps the ways to fit after stopping, and drops them on another move that shows every item', () => {
	const walk = nextLiveHidden(null, { live: true, moving: true, clip: 'walk', hidden: ['hat'] });
	expect(walk).toEqual({ clip: 'walk', items: ['hat'] });
	expect(nextLiveHidden(walk, { live: true, moving: true, clip: 'walk', hidden: ['hat'] })).toBe(
		walk
	);
	// Stopped: Standing shows the hat, the fit stays so it can be clicked.
	expect(nextLiveHidden(walk, { live: true, moving: false, clip: 'idle', hidden: [] })).toBe(walk);
	// Sprint has the hat's frames: the Walk fit no longer describes what plays.
	expect(nextLiveHidden(walk, { live: true, moving: true, clip: 'sprint', hidden: [] })).toBeNull();
	expect(
		nextLiveHidden(walk, { live: true, moving: true, clip: 'sprint', hidden: ['hat'] })
	).toEqual({
		clip: 'sprint',
		items: ['hat']
	});
	expect(nextLiveHidden(walk, { live: false, moving: false, clip: 'walk', hidden: [] })).toBeNull();
});
