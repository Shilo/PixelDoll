import { afterEach, expect, test, vi } from 'vitest';

vi.mock('../../src/lib/store/workspace-mode.ts', () => ({ workspaceCopy: false }));

afterEach(() => {
	vi.unstubAllGlobals();
});

test('the last screen survives a relaunch, and missing, damaged or blocked storage opens Characters', async () => {
	const values = new Map<string, string>();
	const storage = {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, value),
		removeItem: (key: string) => void values.delete(key)
	};
	vi.stubGlobal('localStorage', storage);
	const { clearDestination, readDestination, rememberDestination, replaceDestination } =
		await import('../../src/studio/startupDestination.ts');
	const characters = { project: '', creator: undefined };
	expect(readDestination()).toEqual(characters);
	rememberDestination({ project: 'rig-a', creator: '' });
	expect(readDestination()).toEqual({ project: 'rig-a', creator: '' });

	// A screen that is gone gives way, but never over another tab's newer choice.
	const shown = JSON.stringify(readDestination());
	replaceDestination(shown, { project: '' });
	expect(readDestination()).toEqual(characters);
	rememberDestination({ project: 'rig-b' });
	replaceDestination(shown, { project: '' });
	expect(readDestination().project).toBe('rig-b');

	const [key] = values.keys();
	for (const damaged of ['{', 'null', '{"project":1,"creator":2}']) {
		values.set(key, damaged);
		expect(readDestination()).toEqual(characters);
	}
	clearDestination();
	expect(values.size).toBe(0);

	const blocked = () => {
		throw new Error('blocked');
	};
	vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
	rememberDestination({ project: 'rig-a' });
	clearDestination();
	expect(readDestination()).toEqual(characters);
});
