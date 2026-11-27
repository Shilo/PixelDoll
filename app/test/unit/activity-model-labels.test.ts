import { expect, test, vi } from 'vitest';
import { message } from '../../src/lib/message.ts';
import { jobModelLabel } from '../../src/studio/activityLabels.ts';

vi.mock('svelte-whisper', () => ({ t: (key: string) => key }));

test('Activity shows the picker models for recorded routes and preserves unknown mode IDs', () => {
	const label = (endpoint: string, params: unknown = {}, tag?: string) =>
		jobModelLabel({ method: 'POST', endpoint, params, tag });

	expect(label('/create-character-v3')).toBe('create.form.models.v3.label');
	expect(label('/create-character-with-8-directions', { mode: 'standard' })).toBe(
		'create.form.models.standard.label'
	);
	expect(label('/characters/animations', { mode: 'v3' })).toBe('moveSheet.models.v3');
	expect(label('/characters/animations', { mode: 'new-model' })).toBe('new-model');
	expect(label('/animate-with-skeleton-v3')).toBe('moveSheet.models.skeletonV3');
	expect(label('/create-character-state')).toBe('create.form.models.pro.label');
	expect(label('/edit-animation-v2', {}, 'studio-state')).toBe('create.form.models.pro.label');
	expect(label('/transfer-outfit-v2', {}, 'studio-state')).toBe('create.form.models.pro.label');
	expect(label('/edit-animation-v2', {}, 'studio-appearance')).toBe('create.form.models.pro.label');
	expect(label('/edit-image-pixen')).toBe('stateGeneration.pixenModel');
	expect(label('/edit-animation-v2', {}, 'studio-item')).toBeUndefined();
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
