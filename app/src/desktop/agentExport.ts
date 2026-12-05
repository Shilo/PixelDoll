import { MAX_ZIP_BYTES } from '../lib/store/zip.ts';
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

export interface ExportRequest {
	id: string;
	fingerprint: string;
}

interface RecoveredZip extends VerifiedZip {
	recovery: boolean;
	hasNotes: boolean;
	replayed?: boolean;
}

export async function approvedExportFolder(replay = false) {
	if (workspaceCopy)
		throw new AgentError(
			'Approved export folders are unavailable in workspace copies.',
			'unsupported'
		);
	const build = await invoke<DesktopRendererBuild>('desktop_build');
	if (!build.rendererFeatures?.includes('agent-export-folder'))
		throw new AgentError('Update PixelDoll Desktop to use approved-folder exports.', 'unsupported');
	if (replay && !build.rendererFeatures.includes('agent-export-replay'))
		throw new AgentError(
			'Update PixelDoll Desktop to recover ZIP exports by requestId.',
			'unsupported'
		);
	const destination = await exportFolderStatus();
	if (!destination?.ready)
		throw new AgentError(
			'Ask the user to choose an export folder in Settings > AI apps.',
			'needs_user'
		);
	return destination.id;
}

export async function recoverExportZip(grantId: string, request: ExportRequest) {
	try {
		return await invoke<RecoveredZip | null>('desktop_recover_export_zip', { grantId, request });
	} catch (error) {
		throw exportError(error);
	}
}

export async function writeExportZip(
	grantId: string,
	filename: string,
	bytes: Uint8Array,
	signal: AbortSignal,
	replay?: { request: ExportRequest; recovery: boolean; hasNotes: boolean }
) {
	checkAbort(signal);
	if (bytes.byteLength > MAX_ZIP_BYTES)
		throw new AgentError('The ZIP exceeds the 64 MiB limit for approved folders.', 'invalid');
	try {
		const { recovery, hasNotes, replayed, ...delivery } = await invoke<RecoveredZip>(
			'desktop_write_export_zip',
			bytes,
			{
				headers: {
					'x-pixeldoll-grant': grantId,
					'x-pixeldoll-filename': encodeURIComponent(filename),
					...(replay && {
						'x-pixeldoll-request': replay.request.id,
						'x-pixeldoll-fingerprint': replay.request.fingerprint,
						'x-pixeldoll-recovery': replay.recovery ? '1' : '0',
						'x-pixeldoll-notes': replay.hasNotes ? '1' : '0'
					})
				}
			}
		);
		return { ...delivery, ...(replayed && { recovery, hasNotes, replayed }) };
	} catch (error) {
		throw exportError(error);
	}
}

function exportError(error: unknown) {
	switch (error) {
		case 'export_request_mismatch':
			return new AgentError(
				'This requestId belongs to another ZIP export. Repeat its original arguments or use a new requestId.',
				'invalid'
			);
		case 'export_receipt_missing':
			return new AgentError(
				'No ZIP from this request is present in the approved folder. Check the folder before starting a new export with a new requestId.',
				'not_found'
			);
		case 'export_receipt_changed':
			return new AgentError(
				'The file for this request does not match its ZIP receipt. Check the file before starting a new export with a new requestId.',
				'needs_user'
			);
		case 'export_request_other_grant':
			return new AgentError(
				'This requestId was recorded under an earlier export-folder approval. Check the earlier folder before exporting again with a new requestId.',
				'invalid'
			);
		case 'export_request_name_taken':
			return new AgentError(
				'A file already uses the name reserved for this request. Check that file before starting a new export with a new requestId.',
				'needs_user'
			);
		case 'export_publish_uncertain':
			return new AgentError(
				'The ZIP may have been saved. Repeat the same arguments and requestId to check for it.',
				'not_ready'
			);
		case 'export_publish_failed':
			return new AgentError(
				'The ZIP was not saved. Retry with the same arguments and requestId.',
				'failed'
			);
		case 'export_file_exists':
			return new AgentError(
				'The export folder has no unused name for this ZIP. Move older ZIPs or choose another folder.',
				'needs_user'
			);
		case 'export_folder_expired':
			return new AgentError(
				'The export folder changed. Check it in Settings > AI apps and try again.',
				'needs_user'
			);
		case 'invalid_export_zip':
			return new AgentError(
				'The ZIP exceeds the approved folder limit or has an unsupported file name.',
				'invalid'
			);
		default:
			return new AgentError(
				'PixelDoll could not verify a ZIP save in the approved export folder.',
				'failed'
			);
	}
}
