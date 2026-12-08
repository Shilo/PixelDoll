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
vi.mock('svelte-whisper', () => ({ t: (key: string) => key }));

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

test("a key PixelLab rejects in the editor refreshes PixelDoll's key state", async () => {
	const { options } = await load();
	mocks.refreshBalance.mockClear();
	options.onActivity?.({ type: 'error', code: 'auth' } as never);
	expect(mocks.refreshBalance).toHaveBeenCalledOnce();
});
