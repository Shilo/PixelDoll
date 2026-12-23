import { expect, test } from 'vitest';
import { presentResult, withoutDefaults } from '../../src/studio/automation/presentResult.ts';

test('a reply drops empty lists, empty objects, nulls and default flags at every depth', () => {
	expect(
		withoutDefaults({
			id: 'hat',
			hides: [],
			follow: { mode: 'off', override: null },
			pagination: { items: { nextOffset: null } },
			favorite: false,
			frameEdits: 0,
			rows: [{ materials: [], name: 'a' }]
		})
	).toEqual({ id: 'hat', follow: { mode: 'off' }, rows: [{ name: 'a' }] });
});

test('false and zero stay unless they are the field default, since they answer something', () => {
	const kept = { pass: false, frame: 0, x: 0, connected: false, editable: false, usd: 0 };
	expect(withoutDefaults(kept)).toEqual(kept);
});

test.each([
	['changed', []],
	['changed', false],
	['hasPendingJobs', null],
	['from', null],
	['to', null],
	['openCharacter', null],
	['clipId', null],
	['zoom', null],
	['characters', []],
	['entries', []],
	['deleted', []],
	['versions', []],
	['repositories', []],
	['candidates', []],
	['started', false],
	['stillRunning', false]
])('%s keeps %j because its presence means something', (key, value) => {
	expect(withoutDefaults({ [key]: value })).toEqual({ [key]: value });
});

test.each(['next', 'args', 'outfit', 'worn'])('%s passes through as sent', (key) => {
	const value = { main_hand: null, takeOff: [] };
	expect(withoutDefaults({ [key]: value })).toEqual({ [key]: value });
});

test('a compact Try On quote keeps each model’s look counts and warnings', () => {
	const { data } = presentResult('create_try_on_looks', {}, undefined, {
		data: {
			dryRun: true,
			quote: 'q'.repeat(64),
			warnings: ['May already be charged.'],
			modelGuidance: {
				options: [{ id: 'pro', model: 'Pro', counts: [3, 6, 9], eligible: false, internal: true }]
			}
		}
	});
	expect(data).toMatchObject({
		warnings: ['May already be charged.'],
		models: [{ id: 'pro', model: 'Pro', counts: [3, 6, 9] }]
	});
});
