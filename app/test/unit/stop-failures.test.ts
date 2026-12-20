import { expect, test } from 'vitest';
import { LocalizedError } from '../../src/lib/message.ts';
import { stopFailureNotices } from '../../src/studio/stopFailures.ts';

test('a failed cancel save never hides a stop that may still run and charge', () => {
	const unconfirmed = new LocalizedError(
		'PixelLab did not confirm the stop, so it may still run and charge. Check Activity.',
		'activity.stopNotConfirmed'
	);
	expect(
		stopFailureNotices([
			{ id: 'a', error: new Error('save failed') },
			{ id: 'b', error: unconfirmed },
			{ id: 'c', error: new Error('save failed') }
		])
	).toEqual({ unsaved: ['a', 'c'], unconfirmed });
	expect(stopFailureNotices([])).toEqual({ unsaved: [], unconfirmed: undefined });
});
