import { t, type WhisperKey } from 'whisper-i18n/svelte';

export const displaySwatch = (name: string): string => t(`newItem.swatches.${name}` as WhisperKey);
