import { describe, expect, test } from 'vitest';
import { keepOnceChanged } from '../../src/studio/formDrafts.ts';

describe('creation drafts', () => {
	test('a creator opened and left unchanged does not replace the kept draft', () => {
		const keep = keepOnceChanged(false);
		expect(keep({ group: 'feet', prompt: '' })).toBe(false);
		expect(keep({ group: 'feet', prompt: '' })).toBe(false);
		expect(keep({ group: 'feet', prompt: 'boots' })).toBe(true);
		// Clearing the input again still keeps it: the visit already replaced the earlier draft.
		expect(keep({ group: 'feet', prompt: '' })).toBe(true);
	});
	test('what the screen fills in by itself after opening is part of how it opened', () => {
		const keep = keepOnceChanged(false);
		expect(keep({ prompt: '' })).toBe(false);
		keep.settle();
		expect(keep({ prompt: '', reference: 'frame' })).toBe(false);
		expect(keep({ prompt: 'boots', reference: 'frame' })).toBe(true);
		keep.settle();
		expect(keep({ prompt: 'boots', reference: 'frame' })).toBe(true);
	});
	test('a restored draft is kept from the start', () => {
		expect(keepOnceChanged(true)({ group: 'head', prompt: 'helmet' })).toBe(true);
	});
});
