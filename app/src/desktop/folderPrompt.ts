import { mount } from 'svelte';
import { AgentError, checkAbort, cleanClientName } from '../studio/automation/contract.ts';
import { requestFilePicker } from './filePickerPrompt.ts';
import FolderRequestDialog from './ui/FolderRequestDialog.svelte';

export interface FolderPrompt {
	title: string;
	action: string;
	subject?: string;
	help: string;
	reason: string;
}

/** Asks the user in PixelDoll before an AI app's folder request opens a picker or permission prompt. `pick` runs inside
 *  the user's click, so it must start the browser prompt before its first await. */
export function askForFolder<T>(
	prompt: FolderPrompt,
	pick: () => Promise<T>,
	signal: AbortSignal,
	clientName?: string
): Promise<T> {
	return requestFilePicker<T>(
		(resolve, reject) =>
			mount(FolderRequestDialog, {
				target: document.body,
				props: {
					...prompt,
					clientName: cleanClientName(clientName),
					choose: async () => {
						try {
							checkAbort(signal);
							resolve(await pick());
						} catch (error) {
							if (error instanceof AgentError) reject(error);
							else if (error instanceof DOMException && error.name === 'AbortError')
								reject(new AgentError('The user closed the folder picker.', 'canceled'));
							else {
								console.warn('PixelDoll could not open the folder picker.', error);
								reject(new AgentError('PixelDoll could not open the folder picker.', 'failed'));
							}
						}
					},
					cancel: () => reject(new AgentError('The user declined the folder request.', 'canceled'))
				}
			}),
		signal
	);
}
