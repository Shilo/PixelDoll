import { expect, test } from 'vitest';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { reviewFor } from '../../src/studio/automation/reviews.ts';

const record = (ids: string[]) =>
	({ moveReviews: Object.fromEntries(ids.map((id) => [id, { id }])) }) as unknown as Pick<
		StoredProject,
		'moveReviews'
	>;

test('a review without a move id uses the only waiting one and never names undefined', () => {
	expect(reviewFor(record(['sword-slash']), undefined)).toEqual({ id: 'sword-slash' });
	expect(() => reviewFor(record(['walk', 'run']), undefined)).toThrow(
		'Pass clipId: the Move to review. Waiting: walk, run.'
	);
	expect(() => reviewFor(record([]), 'walk')).toThrow('No Move review is waiting for "walk".');
	expect(() => reviewFor(record([]), undefined)).toThrow('No Move review is waiting.');
});
