import { afterEach, expect, test, vi } from 'vitest';

vi.mock('../../src/lib/store/workspace-mode.ts', () => ({ workspaceCopy: false }));

function storage() {
	const values = new Map<string, string>();
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, value),
		removeItem: (key: string) => void values.delete(key)
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

test('a reload restores its own tab while a new tab opens where any tab last was', async () => {
	const shared = storage();
	vi.stubGlobal('localStorage', shared);
	vi.stubGlobal('sessionStorage', storage());
	const { readDestination, rememberDestination } =
		await import('../../src/studio/startupDestination.ts');
	rememberDestination({ project: 'rig-a' });

	// Another tab opens New character afterwards. It shares localStorage but not this tab's sessionStorage.
	const thisTab = sessionStorage;
	vi.stubGlobal('sessionStorage', storage());
	rememberDestination({ creator: '' });
	expect(readDestination()).toEqual({ project: undefined, creator: '' });

	vi.stubGlobal('sessionStorage', thisTab);
	expect(readDestination()).toEqual({ project: 'rig-a', creator: undefined });

	vi.stubGlobal('sessionStorage', storage());
	expect(readDestination()).toEqual({ project: undefined, creator: '' });
});

test('a missing character leaves only the saved destinations that still name it', async () => {
	vi.stubGlobal('localStorage', storage());
	vi.stubGlobal('sessionStorage', storage());
	const { forgetDestinationProject, readDestination, rememberDestination } =
		await import('../../src/studio/startupDestination.ts');
	rememberDestination({ project: 'rig-gone', creator: 'attempt' });
	// Another tab has since moved on to a different character.
	localStorage.setItem('pixeldoll.studio.destination', JSON.stringify({ project: 'rig-b' }));
	forgetDestinationProject('rig-gone');
	expect(readDestination()).toEqual({ project: undefined, creator: 'attempt' });
	vi.stubGlobal('sessionStorage', storage());
	expect(readDestination()).toEqual({ project: 'rig-b', creator: undefined });
});

test('a tab that never navigated reloads to the screen it opened, not a later tab’s', async () => {
	vi.stubGlobal('localStorage', storage());
	const thisTab = storage();
	vi.stubGlobal('sessionStorage', thisTab);
	const { openDestination, readDestination, rememberDestination } =
		await import('../../src/studio/startupDestination.ts');
	expect(openDestination()).toEqual({});
	vi.stubGlobal('sessionStorage', storage());
	rememberDestination({ creator: '' });
	vi.stubGlobal('sessionStorage', thisTab);
	expect(readDestination()).toEqual({ project: undefined, creator: undefined });
});
