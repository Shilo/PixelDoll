import { message } from '../lib/message.ts';
import { desktopText } from '../locales/desktop/index.ts';
import { listenDesktop } from './native.ts';

export function listenForDownloads() {
	return listenDesktop<{ name: string | null; success: boolean }>(
		'pixeldoll-download-finished',
		({ name, success }) => {
			void import('../studio/state.svelte.ts')
				.then(({ toast }) => {
					if (success)
						toast(name ? desktopText('downloadSaved', { name }) : desktopText('downloadDone'));
					else
						toast(message('download.failedRetry', { label: name ?? desktopText('downloadFile') }), {
							tone: 'danger'
						});
				})
				.catch((error) => console.warn('PixelDoll could not show the download result.', error));
		}
	);
}
