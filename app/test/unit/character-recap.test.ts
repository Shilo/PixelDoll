import { expect, test, vi } from 'vitest';

vi.mock('whisper-i18n/svelte', () => ({
	t: (key: string, vars?: Record<string, unknown>) =>
		vars ? `${key} ${JSON.stringify(vars)}` : key,
	formatNumber: String
}));

const { characterRecap } = await import('../../src/studio/creation/characterRecap.ts');

test('New character’s receipt names what is hard to change later, in Game view’s order', () => {
	expect(
		characterRecap({ directions: 8, camera: 'Low top-down', size: 64, edited: false })
	).toEqual({
		lead: 'creation.hardToChange',
		values: [
			{ text: 'export.count.directions {"count":8}', target: 'directions' },
			{ text: 'Low top-down', target: 'camera' },
			{ text: 'sizePreview.bodyMeasure {"size":"64"}', target: 'sizes' }
		]
	});
});

test('an unreadable size is left out, and hand-edited facings still lead to the facings', () => {
	for (const size of [undefined, null, 0, Number.NaN])
		expect(characterRecap({ directions: 3, camera: 'Side', size, edited: true }).values).toEqual([
			{ text: 'export.count.directions {"count":3}', target: 'directions' },
			{ text: 'Side', target: 'camera' },
			{ text: 'creation.facingsEdited', target: 'facings' }
		]);
});
