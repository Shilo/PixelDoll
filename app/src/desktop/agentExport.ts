import { MAX_ZIP_BYTES } from '../lib/store/zip.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { AgentError, checkAbort } from '../studio/automation/contract.ts';
import type { NextStep } from '../studio/automation/next.ts';

/** The step that asks the user for a missing approved folder in PixelDoll. */
export const folderRequest = (kind: 'export' | 'backup' | 'intake'): NextStep => ({
	tool: 'request_folder_access',
	why: 'Ask the user in PixelDoll to choose the folder. Add reason: one sentence on what you will save or read.',
	args: { kind }
});
import { invoke, type DesktopRendererBuild } from './native.ts';

interface FolderStatus {
	id: string;
	name: string;
	ready: boolean;
}

type Destination = 'export' | 'backup';

export const zipFolderStatus = (destination: Destination) =>
	invoke<FolderStatus | null>(`desktop_${destination}_folder_status`);
/** `path`: a folder the user typed in their AI app instead of choosing one in the OS dialog. */
export const chooseZipFolder = (destination: Destination, path?: string) =>
	invoke<void>(`desktop_choose_${destination}_folder`, path === undefined ? undefined : { path });
export const removeZipFolder = (destination: Destination) =>
	invoke<void>(`desktop_remove_${destination}_folder`);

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
	backup?: BackupSummary;
}

interface BackupSummary {
	characters: number;
	hasOmissions: boolean;
}

/** `media`: the file is a PNG or GIF, which only newer desktop builds accept in the export folder. */
export const approvedExportFolder = (replay = false, media = false) =>
	approvedZipFolder('export', replay, media ? 'agent-export-media' : undefined);
/** `archive`: an archived-data ZIP, which only newer desktop builds accept in the backup folder. */
export const approvedBackupFolder = (archive = false) =>
	approvedZipFolder('backup', false, archive ? 'agent-backup-archive' : undefined);

async function approvedZipFolder(destination: Destination, replay: boolean, feature?: string) {
	if (workspaceCopy)
		throw new AgentError(
			`Approved ${destination} folders are unavailable in workspace copies.`,
			'unsupported'
		);
	const build = await invoke<DesktopRendererBuild>('desktop_build');
	if (!build.rendererFeatures?.includes(`agent-${destination}-folder`))
		throw new AgentError(
			`Update PixelDoll Desktop to use the approved ${destination} folder.`,
			'unsupported'
		);
	if (replay && !build.rendererFeatures.includes('agent-export-replay'))
		throw new AgentError(
			'Update PixelDoll Desktop to recover ZIP exports by requestId.',
			'unsupported'
		);
	if (feature && !build.rendererFeatures.includes(feature))
		throw new AgentError(
			`Update PixelDoll Desktop to save this file to the approved ${destination} folder, or use the picker.`,
			'unsupported'
		);
	const status = await zipFolderStatus(destination);
	if (!status?.ready)
		throw new AgentError(
			destination === 'export'
				? 'Ask the user to choose an export folder in Settings > AI apps.'
				: 'Ask the user to choose a backup folder in Settings > AI apps.',
			'needs_user',
			[folderRequest(destination)]
		);
	// The folder's display name only, never its full path, so the agent can tell the user where the ZIP went.
	return { id: status.id, name: status.name };
}

export async function recoverExportZip(grantId: string, request: ExportRequest) {
	const receipt = await recoverZip('export', grantId, request);
	if (!receipt) return null;
	const { backup: _backup, ...delivery } = receipt;
	return delivery;
}

export async function recoverBackupZip(grantId: string, request: ExportRequest) {
	const receipt = await recoverZip('backup', grantId, request);
	return receipt && backupReceipt(receipt);
}

async function recoverZip(destination: Destination, grantId: string, request: ExportRequest) {
	try {
		return await invoke<RecoveredZip | null>(`desktop_recover_${destination}_zip`, {
			grantId,
			request
		});
	} catch (error) {
		throw exportError(error, destination);
	}
}

export async function writeExportZip(
	grantId: string,
	filename: string,
	bytes: Uint8Array,
	signal: AbortSignal,
	replay?: { request: ExportRequest; recovery: boolean; hasNotes: boolean }
) {
	const {
		recovery,
		hasNotes,
		replayed,
		backup: _backup,
		...delivery
	} = await writeZip('export', grantId, filename, bytes, signal, replay);
	return { ...delivery, ...(replayed && { recovery, hasNotes, replayed }) };
}

export async function writeBackupZip(
	grantId: string,
	filename: string,
	bytes: Uint8Array,
	signal: AbortSignal,
	request: ExportRequest,
	backup: BackupSummary
) {
	return backupReceipt(
		await writeZip('backup', grantId, filename, bytes, signal, { request, backup })
	);
}

function backupReceipt(receipt: RecoveredZip) {
	const { backup, filename, sizeBytes, sha256, replayed } = receipt;
	if (!backup) throw exportError(undefined, 'backup');
	return { filename, sizeBytes, sha256, ...backup, ...(replayed && { replayed }) };
}

async function writeZip(
	destination: Destination,
	grantId: string,
	filename: string,
	bytes: Uint8Array,
	signal: AbortSignal,
	replay?: {
		request: ExportRequest;
		recovery?: boolean;
		hasNotes?: boolean;
		backup?: BackupSummary;
	}
) {
	checkAbort(signal);
	if (bytes.byteLength > MAX_ZIP_BYTES)
		throw new AgentError('The ZIP exceeds the 64 MiB limit for approved folders.', 'invalid');
	try {
		return await invoke<RecoveredZip>(`desktop_write_${destination}_zip`, bytes, {
			headers: {
				'x-pixeldoll-grant': grantId,
				'x-pixeldoll-filename': encodeURIComponent(filename),
				...(replay && {
					'x-pixeldoll-request': replay.request.id,
					'x-pixeldoll-fingerprint': replay.request.fingerprint,
					'x-pixeldoll-recovery': replay.recovery ? '1' : '0',
					'x-pixeldoll-notes': replay.hasNotes ? '1' : '0'
				}),
				...(replay?.backup && {
					'x-pixeldoll-characters': String(replay.backup.characters),
					'x-pixeldoll-omissions': replay.backup.hasOmissions ? '1' : '0'
				})
			}
		});
	} catch (error) {
		throw exportError(error, destination);
	}
}

function exportError(error: unknown, destination: Destination) {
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
				`This requestId was recorded under an earlier ${destination}-folder approval. Check the earlier folder before exporting again with a new requestId.`,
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
				`The ${destination} folder changed. Check it in Settings > AI apps and try again.`,
				'needs_user'
			);
		case 'invalid_export_zip':
			return new AgentError(
				'The ZIP exceeds the approved folder limit or has an unsupported file name.',
				'invalid'
			);
		default:
			return new AgentError(
				`PixelDoll could not verify a ZIP save in the approved ${destination} folder.`,
				'failed'
			);
	}
}
