import { expect, test } from 'vitest';
import { SYNC_TIMING } from '../../../src/lib/sync/config.ts';
import { SyncSchedule } from '../../../src/lib/sync/schedule.ts';

test('steady writes debounce but never postpone a sync past the first write deadline', () => {
	const schedule = new SyncSchedule(SYNC_TIMING.saveDelayMs);
	expect(schedule.saveAt).toBe(Infinity);
	schedule.wrote(1000);
	expect(schedule.saveAt).toBe(6000);
	for (let now = 4000; now < 31000; now += 3000) schedule.wrote(now);
	expect(schedule.saveAt).toBe(31000);
	expect(schedule.takeWrites()).toBe(true);
	expect(schedule.dirty).toBe(false);
});

test('the idle interval grows to five minutes and resets after activity', () => {
	const schedule = new SyncSchedule(SYNC_TIMING.saveDelayMs);
	expect([0, 1, 2, 3].map(() => schedule.nextPoll(false))).toEqual([60000, 120000, 300000, 300000]);
	expect(schedule.nextPoll(true)).toBe(60000);
	expect(schedule.nextPoll(false)).toBe(60000);
});
