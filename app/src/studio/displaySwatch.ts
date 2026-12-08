import { t, type WhisperKey } from 'svelte-whisper/svelte';

export const displaySwatch = (name: string): string => t(`newItem.swatches.${name}` as WhisperKey);
