import { unmount, type mount } from 'svelte';
import { AgentError, checkAbort } from '../studio/automation/contract.ts';
import { invoke, isDesktop } from './native.ts';

// Limit time spent waiting for a choice independently of archive preparation and writing.
const PICKER_TIMEOUT_MS = 90_000;
let active = false;

export async function requestFilePicker<T>(
	mountPrompt: (
		resolve: (value: T) => void,
		reject: (error: unknown) => void
	) => ReturnType<typeof mount>,
	signal: AbortSignal
): Promise<T> {
	checkAbort(signal);
	if (active) throw new AgentError('Another file picker is open in PixelDoll.', 'busy');
	active = true;
	let dialog: ReturnType<typeof mount> | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let abort: (() => void) | undefined;
	try {
		return await new Promise<T>((resolve, reject) => {
			abort = () => reject(new AgentError('The call was canceled.', 'canceled'));
			signal.addEventListener('abort', abort, { once: true });
			timer = setTimeout(
				() =>
					reject(
						new AgentError('No file was selected in time. Try again in PixelDoll.', 'needs_user')
					),
				PICKER_TIMEOUT_MS
			);
			dialog = mountPrompt(resolve, reject);
			// A browser tab shows the prompt where it is; Desktop brings its window forward first.
			if (isDesktop())
				void invoke('desktop_show').catch(() =>
					reject(new AgentError('PixelDoll could not show the file selection prompt.', 'failed'))
				);
		});
	} finally {
		clearTimeout(timer);
		if (abort) signal.removeEventListener('abort', abort);
		try {
			if (dialog) await unmount(dialog);
		} finally {
			active = false;
		}
	}
}
