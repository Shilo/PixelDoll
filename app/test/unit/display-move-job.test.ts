import { describe, expect, it } from 'vitest';
import { displayMoveJob } from '../../src/studio/model.ts';

describe('displayMoveJob', () => {
	const items = [
		{ id: 'pants', name: 'Leather pants' },
		{ id: 'vest', name: 'Police vest' }
	];

	it('names the items of an items-only job so jobs for one move stay distinct', () => {
		expect(displayMoveJob('Slightly lift', { items: ['pants'], itemsOnly: true }, items)).toBe(
			'Slightly lift · Leather pants'
		);
		expect(displayMoveJob('Slightly lift', { items: ['vest'], itemsOnly: true }, items)).toBe(
			'Slightly lift · Police vest'
		);
	});

	it('names the view of a one-view job, as a held redraw queues one per view', () => {
		const view = (dir: string) => dir[0].toUpperCase() + dir.slice(1);
		expect(
			displayMoveJob('Walk', { items: ['vest'], itemsOnly: true, dirs: ['east'] }, items, view)
		).toBe('Walk · Police vest · East');
		expect(
			displayMoveJob(
				'Walk',
				{ items: ['vest'], itemsOnly: true, dirs: ['east', 'west'] },
				items,
				view
			)
		).toBe('Walk · Police vest');
	});

	it('keeps the move name for body moves and unknown items', () => {
		expect(displayMoveJob('Walk', { items: ['pants'] }, items)).toBe('Walk');
		expect(displayMoveJob('Walk', { items: ['gone'], itemsOnly: true }, items)).toBe('Walk');
	});
});
