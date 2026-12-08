// Pixiful's Generate tool in the image editor, on PixelDoll's own PixelLab connection (Pixiful `auth: "host"`).
// Pixiful asks for the key again at every run, so a Forget, a new key or another tab's change applies to the next
// generation. Signed out, Pixiful offers Sign in, which opens PixelDoll's Connect sheet; the key never enters Pixiful's
// own key dialog or storage. See Pixiful docs/architecture/ai-providers.md §8.3.
import type { AiEditorOption } from 'pixiful';
import { t } from 'svelte-whisper/svelte';
import { app, refreshBalance } from '../lib/app.svelte.ts';
import { API_BASE } from '../lib/pixellab/client.ts';

/**
 * Generate's Sign in through PixelDoll's `withKey`. It settles once Connect closes (`untilClosed`), or at once when
 * Connect didn't open: already connected, or `withKey` declined (edit recovery, a publishing move, a tier too low,
 * another tab leading). Pixiful then looks for the key again, so it never waits on a sheet that isn't there.
 */
export function signInWith(
	withKey: (fn: () => void) => void,
	connectOpen: () => boolean,
	untilClosed: (done: () => void) => void
): Promise<void> {
	return new Promise((done) => {
		withKey(done);
		if (connectOpen()) untilClosed(done);
		else done();
	});
}

/** `signIn` opens PixelDoll's Connect sheet and settles when it closes, connected or not. */
export function editorAi(signIn: () => Promise<void>): AiEditorOption {
	return {
		// The tool shows at start only with a key; otherwise Edit › Generate with AI opens Connect.
		ready: !!app.key,
		load: async () => {
			const { AiError, pixelLab } = await import('pixiful/ai');
			// API_BASE is PixelLab's public API in every build (a dev server may point it at a local API).
			const lab = pixelLab({ baseURL: API_BASE });
			if (lab.auth !== 'key') throw new Error("Pixiful's PixelLab provider no longer takes a key.");
			// Keep every descriptive field Pixiful gives PixelLab (links, notice, tagline and any added later);
			// only how it gets its key changes.
			const { auth: _auth, key: _key, connect: _connect, signIn: _signIn, ...about } = lab;
			return {
				providers: [
					{
						...about,
						auth: 'host',
						connect: async () => {
							const key = app.key;
							if (!key) throw new AiError('auth', t('imageEditor.unified.aiConnect'));
							return lab.connect(key);
						},
						signIn
					}
				],
				// A key PixelLab rejected shows as rejected everywhere in PixelDoll (a free balance check confirms it).
				onActivity: (event) => {
					if (event.type === 'error' && event.code === 'auth') void refreshBalance();
				}
			};
		}
	};
}
