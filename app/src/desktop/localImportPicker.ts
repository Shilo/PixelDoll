import { mount } from 'svelte';
import type { ImportKind } from '../studio/state.svelte.ts';
import { requestFilePicker } from './filePickerPrompt.ts';
import LocalImportDialog from './ui/LocalImportDialog.svelte';

const pickLocalZip = (
	signal: AbortSignal,
	kind: 'character' | 'backup' | ImportKind,
	targetName?: string
) =>
	requestFilePicker<File | null>(
		(answer) =>
			mount(LocalImportDialog, { target: document.body, props: { answer, kind, targetName } }),
		signal
	);

export const pickLocalCharacterZip = (signal: AbortSignal) => pickLocalZip(signal, 'character');
export const pickLocalBackupZip = (signal: AbortSignal) => pickLocalZip(signal, 'backup');
export const pickLocalReviewZip = (signal: AbortSignal, kind: ImportKind, targetName: string) =>
	pickLocalZip(signal, kind, targetName);
