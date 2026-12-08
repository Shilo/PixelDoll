import { t } from 'svelte-whisper/svelte';

/** The name of a character Cloud Recovery saves as a separate copy, kept within the 60-character name limit. */
export function recoveredName(name: string) {
	const suffixSize = t('cloudRecovery.copyName', { name: '' }).length;
	const clipped = name
		.slice(0, Math.max(0, 60 - suffixSize))
		.replace(/[\uD800-\uDBFF]$/, '')
		.trimEnd();
	return t('cloudRecovery.copyName', { name: clipped });
}
