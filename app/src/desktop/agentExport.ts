import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { AgentError, checkAbort } from '../studio/automation/contract.ts';
import { invoke, type DesktopRendererBuild } from './native.ts';

interface Destination {
	id: string;
	name: string;
	ready: boolean;
}

export const exportFolderStatus = () => invoke<Destination | null>('desktop_export_folder_status');
export const chooseExportFolder = () => invoke<void>('desktop_choose_export_folder');
export const removeExportFolder = () => invoke<void>('desktop_remove_export_folder');

interface VerifiedZip {
	filename: string;
	sizeBytes: number;
	sha256: string;
}

export async function approvedExportFolder() {
	if (workspaceCopy)
		throw new AgentError(
			'Approved export folders are unavailable in workspace copies.',
			'unsupported'
		);
	const build = await invoke<DesktopRendererBuild>('desktop_build');
	if (!build.rendererFeatures?.includes('agent-export-folder'))
		throw new AgentError('Update PixelDoll Desktop to use approved-folder exports.', 'unsupported');
	const destination = await exportFolderStatus();
	if (!destination?.ready)
		throw new AgentError(
			'Ask the user to choose an export folder in Settings > AI apps.',
			'needs_user'
		);
	return destination.id;
}

export async function writeExportZip(
	grantId: string,
	filename: string,
	bytes: Uint8Array,
	signal: AbortSignal
) {
	checkAbort(signal);
	try {
		return await invoke<VerifiedZip>('desktop_write_export_zip', bytes, {
			headers: {
				'x-pixeldoll-grant': grantId,
				'x-pixeldoll-filename': encodeURIComponent(filename)
			}
		});
	} catch (error) {
		switch (error) {
			case 'export_file_exists':
				throw new AgentError(
					'The export folder has no unused name for this ZIP. Move older ZIPs or choose another folder.',
					'needs_user'
				);
			case 'export_folder_no_safe_write':
				throw new AgentError(
					'This folder cannot publish a ZIP without replacing an existing file. Choose another export folder.',
					'needs_user'
				);
			case 'export_folder_expired':
				throw new AgentError(
					'The export folder changed. Check it in Settings > AI apps and try again.',
					'needs_user'
				);
			case 'invalid_export_zip':
				throw new AgentError(
					'The ZIP exceeds the approved folder limit or has an unsupported file name.',
					'invalid'
				);
			default:
				throw new AgentError(
					'PixelDoll could not verify a ZIP save in the approved export folder.',
					'failed'
				);
		}
	}
}
