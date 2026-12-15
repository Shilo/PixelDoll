import { mount } from 'svelte';
import { requestFilePicker } from './filePickerPrompt.ts';
import { hasSavePicker, supportsArtifactSave } from './artifactSaveSupport.ts';
import { invoke } from './native.ts';
import { AgentError, checkAbort, cleanClientName } from '../studio/automation/contract.ts';
import ArtifactSaveDialog from './ui/ArtifactSaveDialog.svelte';

type SavePicker = (options: {
	suggestedName: string;
	types: Array<{ accept: Record<string, string[]> }>;
	excludeAcceptAllOption: boolean;
}) => Promise<FileSystemFileHandle>;

/** The shell's own save dialog (desktop_save_artifact), for webviews without the File System Access API. */
const NATIVE_SAVE = 'native';
type Saver = SavePicker | typeof NATIVE_SAVE;
interface Saved {
	filename: string;
	sizeBytes: number;
}

const pickerUnavailable =
	'Confirmed Save As is unavailable here. Ask the user to download from Studio.';

export function savePicker(): Saver {
	if (supportsArtifactSave()) {
		const host = window as unknown as { showSaveFilePicker: SavePicker };
		return hasSavePicker() ? host.showSaveFilePicker.bind(host) : NATIVE_SAVE;
	}
	throw new AgentError(pickerUnavailable, 'unsupported');
}

const canceled = () => new AgentError('The user canceled the save in PixelDoll.', 'canceled');

/** Opens the shell's save dialog and writes the bytes there. Once the dialog is open the user decides, so neither the
 *  call's signal nor the prompt's time limit can stop a save the user then confirms. */
async function saveNatively(bytes: Uint8Array, filename: string): Promise<Saved> {
	let saved: { name: string; sizeBytes: number } | null;
	try {
		saved = await invoke<{ name: string; sizeBytes: number } | null>(
			'desktop_save_artifact',
			bytes,
			{
				headers: { 'x-pixeldoll-filename': encodeURIComponent(filename) }
			}
		);
	} catch (error) {
		if (error === 'save_busy') throw new AgentError('Another save is open in PixelDoll.', 'busy');
		if (error === 'save_wrong_type')
			throw new AgentError(
				`The chosen name must keep the ${filename.slice(filename.lastIndexOf('.'))} file type. Try again.`,
				'failed'
			);
		throw new AgentError(
			'PixelDoll could not confirm the save. Check the selected destination.',
			'failed'
		);
	}
	if (!saved) throw canceled();
	return { filename: saved.name, sizeBytes: saved.sizeBytes };
}

export async function saveArtifact(
	picker: Saver,
	artifact: {
		bytes: Uint8Array;
		filename: string;
		kind: 'zip' | 'png' | 'gif';
		recovery?: boolean;
	},
	signal: AbortSignal,
	clientName?: string
): Promise<Saved> {
	const { bytes, filename, kind, recovery } = artifact;
	const mime = kind === 'zip' ? 'application/zip' : `image/${kind}`;
	const chosen = await requestFilePicker<FileSystemFileHandle | { native: Promise<Saved> }>(
		(resolve, reject) =>
			mount(ArtifactSaveDialog, {
				target: document.body,
				props: {
					filename,
					recovery,
					clientName: cleanClientName(clientName),
					choose: async () => {
						// Start the picker in the click handler, before transient activation is lost.
						try {
							checkAbort(signal);
							if (picker === NATIVE_SAVE) {
								resolve({ native: saveNatively(bytes, filename) });
								return;
							}
							resolve(
								await picker({
									suggestedName: filename,
									types: [{ accept: { [mime]: [`.${kind}`] } }],
									excludeAcceptAllOption: true
								})
							);
						} catch (error) {
							if (error instanceof AgentError) reject(error);
							else if (error instanceof DOMException && error.name === 'AbortError')
								reject(canceled());
							else if (
								error instanceof DOMException &&
								['SecurityError', 'NotSupportedError'].includes(error.name)
							)
								reject(new AgentError(pickerUnavailable, 'unsupported'));
							else reject(new AgentError('PixelDoll could not open the save picker.', 'failed'));
						}
					},
					cancel: () => reject(canceled())
				}
			}),
		signal
	);
	if ('native' in chosen) return chosen.native;
	const handle = chosen;
	checkAbort(signal);
	if (typeof handle.createWritable !== 'function')
		throw new AgentError(pickerUnavailable, 'unsupported');
	let stream: FileSystemWritableFileStream | undefined;
	try {
		stream = await handle.createWritable();
		checkAbort(signal);
		await stream.write(bytes as Uint8Array<ArrayBuffer>);
		checkAbort(signal);
		// The browser commits the staged bytes when close succeeds.
		await stream.close();
	} catch (error) {
		await stream
			?.abort()
			.catch(() => console.warn('PixelDoll could not discard a staged artifact write.'));
		if (error instanceof AgentError) throw error;
		throw new AgentError(
			'PixelDoll could not confirm the save. Check the selected destination.',
			'failed'
		);
	}
	return { filename: handle.name, sizeBytes: bytes.byteLength };
}
