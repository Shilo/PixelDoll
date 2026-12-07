// Pixiful's Generate tool in the image editor, on PixelDoll's own PixelLab connection (Pixiful `auth: "host"`).
// Pixiful asks for the key again at every run, so a Forget, a new key or another tab's change applies to the next
// generation. Signed out, Pixiful offers Sign in, which opens PixelDoll's Connect sheet; the key never enters Pixiful's
// own key dialog or storage. See Pixiful docs/architecture/ai-providers.md §8.3.
import type { AiEditorOption } from 'pixiful';
import { t } from 'svelte-whisper';
import { app, refreshBalance } from '../lib/app.svelte.ts';
import { API_BASE } from '../lib/pixellab/client.ts';

/** `signIn` opens PixelDoll's Connect sheet and settles when it closes, connected or not. */
export function editorAi(signIn: () => Promise<void>): AiEditorOption {
	return {
		// The tool shows at start only with a key; otherwise Edit › Generate with AI opens Connect.
		ready: !!app.key,
		load: async () => {
			const { AiError, pixelLab } = await import('pixiful/ai');
			// API_BASE is PixelLab's public API in every build (a dev server may point it at a local API).
			const lab = pixelLab({ baseURL: API_BASE });
			return {
				providers: [
					{
						id: lab.id,
						label: lab.label,
						origin: lab.origin,
						...(lab.links && { links: lab.links }),
						...(lab.notice && { notice: lab.notice }),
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
