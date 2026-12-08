import { t } from 'svelte-whisper/svelte';
import type { PwaError } from '../lib/pwa.ts';
import { displayStorageTabMessage } from './tabGuidance.svelte.ts';

/** A list holds the failures of one update check, which resumes by itself. */
export function displayPwaError(error: PwaError): string {
	return Array.isArray(error)
		? [...error.map(displayStorageTabMessage), t('pwa.checksResume')].join(' ')
		: displayStorageTabMessage(error);
}
