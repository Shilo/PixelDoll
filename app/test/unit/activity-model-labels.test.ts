import { expect, test, vi } from 'vitest';
import { message } from '../../src/lib/message.ts';
import { jobModelLabel } from '../../src/studio/activityLabels.ts';

vi.mock('svelte-whisper/svelte', () => ({ t: (key: string) => key, formatNumber: String }));

test('Activity names the real model each recorded route ran on and preserves unknown mode IDs', () => {
	const label = (endpoint: string, params: unknown = {}, tag?: string) =>
		jobModelLabel({ method: 'POST', endpoint, params, tag });

	expect(label('/create-character-v3')).toBe('V3');
	expect(label('/create-character-with-8-directions', { mode: 'standard' })).toBe('Standard');
	expect(label('/characters/animations', { mode: 'v3' })).toBe('V3');
	expect(label('/characters/animations', { mode: 'new-model' })).toBe('new-model');
	expect(label('/animate-with-skeleton-v3')).toBe('Skeleton V3');
	expect(label('/create-character-state')).toBe('Pro');
	expect(label('/edit-animation-v2', {}, 'studio-state')).toBe('Pro');
	expect(label('/transfer-outfit-v2', {}, 'studio-state')).toBe('Pro');
	expect(label('/edit-animation-v2', {}, 'studio-appearance')).toBe('Pro');
	expect(label('/edit-image-pixen')).toBe('Pixen');
	expect(label('/edit-animation-v2', {}, 'studio-item')).toBeUndefined();
	// An item redrawn on a move's view names the model its route runs.
	const view = message('activity.titleItemView', { item: 'Cap', move: 'Idle', direction: 'South' });
	for (const [endpoint, model] of [
		['/edit-animation-v2', 'Pro'],
		['/inpaint-v3', 'Inpaint V3']
	])
		expect(
			jobModelLabel({ method: 'POST', endpoint, params: {}, tag: 'studio-move', title: view })
		).toBe(model);
	for (const key of ['activity.titleRegistering', 'activity.titleSetup'] as const)
		expect(
			jobModelLabel({
				method: 'POST',
				endpoint: '/create-character-v3',
				params: {},
				title: message(key, { name: 'Test' })
			})
		).toBeUndefined();
});
