import { mount } from 'svelte';
import { requestFilePicker } from './filePickerPrompt.ts';
import { isDesktop } from './native.ts';
import { AgentError, checkAbort, cleanClientName } from '../studio/automation/contract.ts';
import ArtifactSaveDialog from './ui/ArtifactSaveDialog.svelte';

type SavePicker = (options: {
	suggestedName: string;
	types: Array<{ accept: Record<string, string[]> }>;
	excludeAcceptAllOption: boolean;
}) => Promise<FileSystemFileHandle>;

export function savePicker(): SavePicker {
	if (isDesktop() && window.isSecureContext) {
		const host = window as Window & { showSaveFilePicker?: SavePicker };
		if (typeof host.showSaveFilePicker === 'function') return host.showSaveFilePicker.bind(host);
	}
	throw new AgentError(
		'Confirmed saves need a save picker in the PixelDoll desktop app.',
		'unsupported'
	);
}

const canceled = () => new AgentError('The user canceled the save in PixelDoll.', 'canceled');

export async function saveArtifact(
	picker: SavePicker,
	artifact: {
		bytes: Uint8Array;
		filename: string;
		kind: 'zip' | 'png' | 'gif';
		recovery?: boolean;
	},
	signal: AbortSignal,
	clientName?: string
) {
	const { bytes, filename, kind, recovery } = artifact;
	const mime = kind === 'zip' ? 'application/zip' : `image/${kind}`;
	const handle = await requestFilePicker<FileSystemFileHandle>(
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
								reject(
									new AgentError('This desktop window cannot open a save picker.', 'unsupported')
								);
							else reject(new AgentError('PixelDoll could not open the save picker.', 'failed'));
						}
					},
					cancel: () => reject(canceled())
				}
			}),
		signal
	);
	checkAbort(signal);
	if (typeof handle.createWritable !== 'function')
		throw new AgentError('This desktop window cannot write to the selected file.', 'unsupported');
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
