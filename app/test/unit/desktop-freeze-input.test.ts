// The quit and update flows freeze the page while they save, and Studio's shortcuts listen on window, which inert does
// not reach. The two flows can overlap, so one of them thawing must not unfreeze the page the other still holds.
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

test('a freeze swallows window shortcuts until every holder thaws', async () => {
	const body = { inert: false };
	const listeners = new Set<(event: KeyboardEvent) => void>();
	vi.stubGlobal('document', { querySelectorAll: () => [body] });
	vi.stubGlobal('window', {
		addEventListener: (_: string, listener: (event: KeyboardEvent) => void) =>
			listeners.add(listener),
		removeEventListener: (_: string, listener: (event: KeyboardEvent) => void) =>
			listeners.delete(listener)
	});
	const { freezeInput } = await import('../../src/desktop/native.ts');
	const press = () => {
		const event = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() };
		for (const listener of listeners) listener(event as unknown as KeyboardEvent);
		return event.stopImmediatePropagation.mock.calls.length > 0;
	};

	const thawQuit = freezeInput();
	const thawUpdate = freezeInput();
	expect(body.inert).toBe(true);
	expect(press()).toBe(true);

	thawQuit();
	thawQuit();
	expect(body.inert).toBe(true);
	expect(press()).toBe(true);

	thawUpdate();
	expect(body.inert).toBe(false);
	expect(press()).toBe(false);
});
