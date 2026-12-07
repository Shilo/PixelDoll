import { mount } from 'svelte';
import { requestFilePicker } from './filePickerPrompt.ts';
import LocalImportDialog from './ui/LocalImportDialog.svelte';

const pickLocalZip = (signal: AbortSignal, kind: 'character' | 'backup') =>
	requestFilePicker<File | null>(
		(answer) => mount(LocalImportDialog, { target: document.body, props: { answer, kind } }),
		signal
	);

export const pickLocalCharacterZip = (signal: AbortSignal) => pickLocalZip(signal, 'character');
export const pickLocalBackupZip = (signal: AbortSignal) => pickLocalZip(signal, 'backup');
