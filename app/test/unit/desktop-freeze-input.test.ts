// The quit and update flows freeze the page while they save, and Studio's shortcuts listen on window, which inert does
// not reach. The two flows can overlap, so one of them thawing must not unfreeze the page the other still holds.
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

type Listener = (event: KeyboardEvent) => void;

test('a freeze stops window shortcuts until every holder thaws', async () => {
	const body = { inert: false };
	// Window listeners by phase, as a keydown reaches them: capture first, then bubble, unless one stops it.
	const capture = new Set<Listener>(),
		bubble = new Set<Listener>();
	const phase = (options?: boolean | AddEventListenerOptions) =>
		(typeof options === 'boolean' ? options : options?.capture) ? capture : bubble;
	vi.stubGlobal('document', { querySelectorAll: () => [body] });
	vi.stubGlobal('window', {
		addEventListener: (type: string, listener: Listener, options?: boolean) => {
			if (type === 'keydown') phase(options).add(listener);
		},
		removeEventListener: (type: string, listener: Listener, options?: boolean) => {
			if (type === 'keydown') phase(options).delete(listener);
		}
	});
	const { freezeInput } = await import('../../src/desktop/native.ts');
	// Studio's shortcuts, such as Undo, were registered first and listen in the bubble phase.
	const undo = vi.fn();
	bubble.add(undo);
	// The default action is kept: on macOS canceling it would also block menu shortcuts such as Cmd+Q.
	const preventDefault = vi.fn();
	const press = () => {
		let stopped = false;
		const event = {
			preventDefault,
			stopImmediatePropagation: () => (stopped = true)
		} as unknown as KeyboardEvent;
		for (const listener of [...capture, ...bubble]) {
			if (stopped) break;
			listener(event);
		}
	};

	const thawQuit = freezeInput();
	const thawUpdate = freezeInput();
	expect(body.inert).toBe(true);
	press();
	expect(undo).not.toHaveBeenCalled();

	thawQuit();
	thawQuit();
	expect(body.inert).toBe(true);
	press();
	expect(undo).not.toHaveBeenCalled();

	thawUpdate();
	expect(body.inert).toBe(false);
	expect(capture.size).toBe(0);
	press();
	expect(undo).toHaveBeenCalledOnce();
	expect(preventDefault).not.toHaveBeenCalled();
});
