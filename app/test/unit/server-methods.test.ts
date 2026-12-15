import { afterEach, expect, it, vi } from 'vitest';
import {
	answerMethod,
	MethodError,
	SERVER_CAPABILITIES,
	SERVER_METHODS,
	serverRegistration,
	sessionClosed,
	type MethodContext,
	type MethodHandler
} from '../../src/studio/automation/serverMethods.ts';

const context = {
	session: 's1',
	client: 'Fixture',
	profile: 'full',
	signal: new AbortController().signal
};

afterEach(() => vi.restoreAllMocks());

it('registers nothing while Studio serves only tools', () => {
	expect(SERVER_CAPABILITIES).toEqual({});
	expect(SERVER_METHODS).toEqual({});
	expect(serverRegistration()).toEqual({});
});

it('registers the capabilities and the method names, with a revision when the site gives one', () => {
	const methods: Record<string, MethodHandler> = {
		'prompts/list': () => ({ prompts: [] }),
		'prompts/get': () => ({ messages: [] })
	};
	expect(serverRegistration({ prompts: { listChanged: true } }, methods)).toEqual({
		capabilities: { prompts: { listChanged: true } },
		methods: ['prompts/list', 'prompts/get']
	});
	expect(serverRegistration({}, methods, 'prompts-2')).toEqual({
		capabilities: {},
		methods: ['prompts/list', 'prompts/get'],
		revision: 'prompts-2'
	});
});

it('answers a registered method with its result and tells the handler who asks', async () => {
	let asked: MethodContext | undefined;
	const handler = vi.fn<MethodHandler>(async (_params, context) => {
		asked = context;
		return { prompts: [{ name: 'dress' }], ttlMs: 0 };
	});
	const reply = await answerMethod(
		'prompts/list',
		{ params: { cursor: 'c1' }, protocolVersion: '2026-07-28' },
		context,
		{ 'prompts/list': handler }
	);
	expect(reply).toEqual({ result: { prompts: [{ name: 'dress' }], ttlMs: 0 } });
	expect(handler).toHaveBeenCalledWith(
		{ cursor: 'c1' },
		// Outside PixelDoll Desktop a handler still has a notify, which sends nothing.
		{ ...context, protocolVersion: '2026-07-28', notify: expect.any(Function) }
	);
	expect(await asked?.notify('notifications/message')).toBe(false);
});

it('tells every listener of a closed connection, also after one of them throws', () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const heard: (string | undefined)[] = [];
	const listeners = [
		() => {
			throw new Error('broken listener');
		},
		(session?: string) => void heard.push(session)
	];
	sessionClosed('s', listeners);
	// No session: every connection ended.
	sessionClosed(undefined, listeners);
	expect(heard).toEqual(['s', undefined]);
	expect(warn).toHaveBeenCalledTimes(2);
	warn.mockRestore();
});

it('turns every failure into a JSON-RPC error and never rejects', async () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const methods: Record<string, MethodHandler> = {
		'prompts/get': () => {
			throw new MethodError(-32602, 'Unknown prompt.', { name: 'x' });
		},
		'resources/read': () => {
			throw new Error('disk');
		},
		'resources/list': () => [],
		'completion/complete': () => null
	};
	const ask = (method: string) => answerMethod(method, { protocolVersion: null }, context, methods);
	expect(await ask('prompts/get')).toEqual({
		error: { code: -32602, message: 'Unknown prompt.', data: { name: 'x' } }
	});
	const internal = { error: { code: -32603, message: 'PixelDoll could not answer this request.' } };
	expect(await ask('resources/read')).toEqual(internal);
	expect(await ask('resources/list')).toEqual(internal);
	expect(await ask('completion/complete')).toEqual(internal);
	// A method this page does not answer, including a name every object inherits.
	expect(await ask('prompts/list')).toEqual({ error: { code: -32601, message: 'prompts/list' } });
	expect(await ask('constructor')).toEqual({ error: { code: -32601, message: 'constructor' } });
	expect(warn).toHaveBeenCalledTimes(3);
});
