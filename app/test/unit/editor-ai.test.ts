import { expect, test, vi } from 'vitest';
import { pixelLab, type AiKeylessProviderDefinition, type AiOptionsLoader } from 'pixiful/ai';

const mocks = vi.hoisted(() => ({
	app: { key: '' },
	refreshBalance: vi.fn(async () => {})
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: mocks.app,
	refreshBalance: mocks.refreshBalance
}));
vi.mock('svelte-whisper/svelte', () => ({ t: (key: string) => key }));

const { editorAi } = await import('../../src/studio/editorAi.ts');

async function load(signIn = async () => {}) {
	const options = await (editorAi(signIn) as AiOptionsLoader).load();
	const [provider] = options.providers as readonly AiKeylessProviderDefinition[];
	return { options, provider };
}

test("the image editor's Generate keeps PixelLab's own description but takes PixelDoll's key", async () => {
	const signIn = vi.fn(async () => {});
	const { provider } = await load(signIn);
	const { auth: _auth, key: _key, connect: _connect, signIn: _signIn, ...about } = pixelLab();
	expect(provider).toMatchObject({ ...about, auth: 'host', signIn });
	expect(provider.tagline).toBeTruthy();
	expect(provider).not.toHaveProperty('key');

	mocks.app.key = '';
	await expect(provider.connect()).rejects.toMatchObject({ code: 'auth' });
	mocks.app.key = 'test-key';
	const lab = await provider.connect();
	const models = await lab.models({ signal: new AbortController().signal, fetch });
	expect(models.some((model) => model.tiers?.length)).toBe(true);
});

test("Enhance prompt rewrites the words with PixelDoll's key", async () => {
	const { provider } = await load();
	mocks.app.key = 'test-key';
	const lab = await provider.connect();
	const models = await lab.models({ signal: new AbortController().signal, fetch });
	const model = models.find((model) => model.enhance);
	expect(model, 'a PixelLab model that offers Enhance prompt').toBeDefined();
	const sent: Request[] = [];
	const mocked = (async (input: RequestInfo | URL, init?: RequestInit) => {
		sent.push(new Request(input, init));
		return Response.json({ enhanced_prompt: 'a knight in red armor', usage: { usd: 0.0003 } });
	}) as typeof fetch;
	const result = await lab.enhance!(
		{
			model: model!.id,
			prompt: 'a knight',
			size: { width: 64, height: 64 },
			background: 'transparent',
			count: 1
		},
		{ signal: new AbortController().signal, fetch: mocked, maxLength: 500 } as never
	);
	expect(result.prompt).toBe('a knight in red armor');
	expect(sent).toHaveLength(1);
	expect(sent[0].url).toMatch(/\/enhance-pixen-prompt$/);
	expect(sent[0].headers.get('authorization')).toBe('Bearer test-key');
});

test("a key PixelLab rejects in the editor refreshes PixelDoll's key state", async () => {
	const { options } = await load();
	mocks.refreshBalance.mockClear();
	options.onActivity?.({ type: 'error', code: 'auth' } as never);
	expect(mocks.refreshBalance).toHaveBeenCalledOnce();
});

test("Generate's Sign in settles when withKey declines, is already connected, or once Connect closes", async () => {
	const { signInWith } = await import('../../src/studio/editorAi.ts');
	// Edit recovery, a publishing move, a low tier or another tab leading: withKey returns without Connect.
	await signInWith(
		() => {},
		() => false,
		() => expect.fail('Connect never opened')
	);
	await signInWith(
		(fn) => fn(),
		() => false,
		() => expect.fail('Connect never opened')
	);

	let close: (() => void) | undefined;
	let settled = false;
	const pending = signInWith(
		() => {},
		() => true,
		(done) => (close = done)
	).then(() => (settled = true));
	await Promise.resolve();
	expect(settled).toBe(false);
	close!();
	await pending;
	expect(settled).toBe(true);
});
