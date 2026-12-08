// App-level actions for AI apps: asking for a Desktop folder grant, taking over generation jobs from another tab, clearing
// Activity, and reading or installing an update. Each one the user must decide waits for them in PixelDoll: the folder
// picker opens only from their click, and Clear and Install need their approval because neither can be undone.
import { get as readStore } from 'svelte/store';
import { getLocale, t } from 'svelte-whisper/svelte';
import { message } from '../../lib/message.ts';
import { queue } from '../../lib/pixellab/queue.ts';
import { pwa, requestUpdate } from '../../lib/pwa.ts';
import { compareVersions, fetchReleaseIndex, fetchReleaseNotes } from '../../lib/releases.ts';
import { englishMessage } from '../../lib/report/english.ts';
import { isDesktop } from '../../lib/renderer.ts';
import { cleanUp, updateBlocked } from '../state.svelte.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	cleanClientName,
	type Json,
	type ToolHandler
} from './contract.ts';
import { plain } from './delivery.ts';
import type { Elicit } from './interactions.ts';
import { APPROVE_FIELD } from './callContext.ts';
import { confirmIrreversible } from './paid/approval.ts';
import { confirmForm } from './paid/hostForms.ts';

/** How long a follower tab asks the leading tab for its jobs before giving up. */
const HANDOFF_WAIT_MS = 2 * 60_000;

const FOLDERS = {
	export: { title: 'desktop.agentExportTitle', help: 'desktop.agentExportHelp' },
	backup: { title: 'desktop.agentBackupTitle', help: 'desktop.agentBackupHelp' },
	intake: { title: 'desktop.agentFolderTitle', help: 'desktop.agentFolderHelp' }
} as const;
type FolderKind = keyof typeof FOLDERS;

async function folderStatus(kind: FolderKind) {
	if (kind === 'intake') return (await import('../../desktop/agentFolder.ts')).agentFolderStatus();
	const { zipFolderStatus } = await import('../../desktop/agentExport.ts');
	try {
		return await zipFolderStatus(kind);
	} catch {
		throw new AgentError(
			`This PixelDoll Desktop cannot grant a ${kind} folder. Ask the user to update it.`,
			'unsupported'
		);
	}
}

/** An update ready to install now: the Desktop app's own, else Studio's. Null when none is ready. */
async function readyUpdate(): Promise<{ kind: 'desktop' | 'studio'; version: string } | null> {
	if (isDesktop()) {
		const { invoke } = await import('../../desktop/native.ts');
		const build = await invoke<{ nativeUpdater?: boolean }>('desktop_build').catch(() => null);
		if (build?.nativeUpdater) {
			const status = await invoke<{ kind: string; version?: string }>('desktop_native_update', {
				retry: false
			}).catch(() => null);
			if (status?.kind === 'ready' && status.version)
				return { kind: 'desktop', version: status.version };
		}
	}
	const { available, ready } = readStore(pwa);
	return available && ready ? { kind: 'studio', version: available.version } : null;
}

const zipFolderError = (error: unknown) =>
	error === 'export_folder_no_safe_write'
		? new AgentError(
				'That folder cannot hold files safely (its file system cannot replace files atomically). Ask the user to choose another.',
				'failed'
			)
		: error;

/** Why a folder path the user typed in the AI app was refused, from the native check. */
const TYPED_PATH_ERRORS: Record<string, string> = {
	folder_path_invalid:
		'The path the user typed is not a full folder path. Ask the user to answer again with a full path or the folder window.',
	folder_path_not_found:
		'No folder exists at the path the user typed. Ask the user to answer again with an existing folder or the folder window.',
	folder_path_network:
		'PixelDoll cannot use a network folder by typed path. Ask the user to answer again and choose it in the folder window.',
	folder_path_not_allowed:
		'PixelDoll cannot use that folder: it is a drive, the home folder itself, a system folder or PixelDoll’s own data. Ask the user to choose another.',
	project_folder_not_writable:
		'PixelDoll cannot save files in that folder. Ask the user to choose another.'
};

async function grantedFolder(kind: FolderKind, signal: AbortSignal) {
	const after = await folderStatus(kind);
	checkAbort(signal);
	return {
		data: {
			kind,
			result: after?.ready ? 'granted' : 'not_granted',
			...(after && { folder: plain(after.name, 200) }),
			changed: true
		}
	};
}

/** A folder question for the AI app's form: allow, and how to choose the folder (the folder window, or a path the user
 *  types). The model never supplies the path: only the user's answer does. */
export function folderForm(
	title: string,
	clientName: string | undefined,
	help: string,
	reason: string
) {
	const client = cleanClientName(clientName);
	const app = client
		? String.fromCodePoint(0x2068) + client + String.fromCodePoint(0x2069)
		: t('desktop.genericRequester');
	const form = confirmForm(
		[
			title,
			t('desktop.requestFrom', { app }),
			help,
			`${t('desktop.purposeProvided')}: “${reason}”`
		],
		t('desktop.hostFolderAllow')
	);
	form.requestedSchema.properties.how = {
		type: 'string',
		title: t('desktop.hostFolderHow'),
		oneOf: [
			{ const: 'dialog', title: t('desktop.hostFolderDialog') },
			{ const: 'path', title: t('desktop.hostFolderPath') }
		],
		default: 'dialog'
	};
	form.requestedSchema.properties.path = {
		type: 'string',
		title: t('desktop.hostFolderPathField'),
		maxLength: 1024
	};
	return form;
}

/** The path the user typed in an accepted folderForm, or undefined for the folder window. Throws when they declined. */
export function typedFolder(content: Record<string, unknown>) {
	if (content[APPROVE_FIELD] !== true)
		throw new AgentError(
			'The user declined, so nothing changed. Ask the user before trying again.',
			'needs_user'
		);
	const typed = content.how === 'path' ? String(content.path ?? '').trim() : undefined;
	if (typed === '') throw new AgentError(TYPED_PATH_ERRORS.folder_path_invalid, 'needs_user');
	return typed;
}

/** The native check's refusal of a typed path, as the user's next step. */
export const typedFolderError = (error: unknown) =>
	typeof error === 'string' && TYPED_PATH_ERRORS[error]
		? new AgentError(TYPED_PATH_ERRORS[error], 'needs_user')
		: error;

/** request_folder_access answered in the AI app's form: open the native folder window, or use a path the user typed,
 *  which the desktop shell checks before granting it. A tool argument can never supply the path. */
export function folderAccessQuestion(args: Record<string, unknown>, clientName?: string): Elicit {
	const kind = args.kind as FolderKind;
	return {
		async form(signal) {
			if (!isDesktop()) return;
			const before = await folderStatus(kind);
			checkAbort(signal);
			if (before?.ready) return;
			// A browser folder handle needs a click inside PixelDoll, so only the native folder can be granted here.
			if (
				kind === 'intake' &&
				!(await (await import('../../desktop/agentFolder.ts')).usesNativeFolder())
			)
				return;
			return folderForm(
				t(FOLDERS[kind].title),
				clientName,
				t(FOLDERS[kind].help),
				plain(String(args.reason), 300)
			);
		},
		async accept(content, signal) {
			const typed = typedFolder(content);
			try {
				if (kind === 'intake')
					await (await import('../../desktop/agentFolder.ts')).chooseAgentFolder(typed);
				else
					await (
						await import('../../desktop/agentExport.ts')
					)
						.chooseZipFolder(kind, typed)
						.catch((error: unknown) => {
							throw zipFolderError(error);
						});
			} catch (error) {
				throw typedFolderError(error);
			}
			return grantedFolder(kind, signal);
		}
	};
}

export const appTools: Record<string, ToolHandler> = {
	async request_folder_access(args, signal, _session, clientName) {
		if (!isDesktop())
			throw new AgentError('Approved folders are part of PixelDoll Desktop.', 'unsupported');
		const kind = args.kind as FolderKind;
		const before = await folderStatus(kind);
		checkAbort(signal);
		if (before?.ready)
			return { data: { kind, result: 'granted', folder: plain(before.name, 200), changed: false } };
		let pick: () => Promise<unknown>;
		if (kind === 'intake') {
			const { chooseAgentFolder } = await import('../../desktop/agentFolder.ts');
			// A browser folder handle that lost access only needs the user to allow it again.
			pick =
				(before as { reconnect?: () => Promise<PermissionState> } | null)?.reconnect ??
				chooseAgentFolder;
		} else {
			const { chooseZipFolder } = await import('../../desktop/agentExport.ts');
			pick = () =>
				chooseZipFolder(kind).catch((error: unknown) => {
					throw zipFolderError(error);
				});
		}
		const { askForFolder } = await import('../../desktop/folderPrompt.ts');
		await askForFolder(
			{
				title: t(FOLDERS[kind].title),
				action: t('desktop.agentFolderChoose'),
				help: t(FOLDERS[kind].help),
				reason: plain(String(args.reason), 300)
			},
			pick,
			signal,
			clientName
		);
		return grantedFolder(kind, signal);
	},

	/** What a click on a paid button in a follower tab does: ask the leading tab to hand over its generation jobs. */
	async request_tab_handoff(_args, signal) {
		if (isDesktop())
			throw new AgentError(
				'PixelDoll Desktop has one window, so it always runs the jobs.',
				'unsupported'
			);
		await ready(signal);
		if (queue.role !== 'follower') return { data: { role: 'leader' } };
		queue.requestHandoff(true);
		let stop = () => {};
		try {
			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(
					() =>
						reject(
							new AgentError(
								'The other PixelDoll tab keeps its jobs while they run. Try again when they finish, or ask the user to close that tab.',
								'busy'
							)
						),
					HANDOFF_WAIT_MS
				);
				const abort = () => reject(new AgentError('The call was canceled.', 'canceled'));
				signal.addEventListener('abort', abort, { once: true });
				const unsubscribe = queue.subscribe(() => {
					if (queue.role !== 'follower') resolve();
				});
				stop = () => {
					clearTimeout(timer);
					signal.removeEventListener('abort', abort);
					unsubscribe();
				};
			});
		} finally {
			stop();
			if (queue.role === 'follower') queue.requestHandoff(false);
		}
		return { data: { role: 'leader' } };
	},

	async delete_finished_activity(_args, signal, _session, clientName) {
		await ready(signal);
		if (queue.role === 'follower')
			throw new AgentError(
				'Another PixelDoll tab runs the jobs, so Activity is cleared there. request_tab_handoff moves them here.',
				'busy'
			);
		await confirmIrreversible(message('desktop.clearActivityPurpose'), clientName, signal);
		checkAbort(signal);
		const { jobs, blobs } = await cleanUp();
		return {
			data: {
				result: 'cleared',
				jobs,
				images: blobs,
				note: 'Running work and jobs that drafts or reviews still use are kept.'
			}
		};
	},

	async get_release_notes(args, signal) {
		await ready(signal);
		let releases;
		try {
			releases = await fetchReleaseIndex();
		} catch {
			throw new AgentError(
				'PixelDoll could not load the release notes. Try again later.',
				'failed'
			);
		}
		checkAbort(signal);
		const wanted = args.version as string | undefined;
		const entry = wanted ? releases.find(({ version }) => version === wanted) : releases[0];
		if (!entry)
			throw new AgentError(
				wanted ? `No release "${wanted}".` : 'No release notes are published yet.',
				'not_found'
			);
		let notes;
		try {
			notes = (await fetchReleaseNotes(entry.version, getLocale() || 'en')).notes;
		} catch {
			throw new AgentError('PixelDoll could not load these release notes.', 'failed');
		}
		const update = await readyUpdate();
		checkAbort(signal);
		return {
			data: {
				version: entry.version,
				date: entry.date,
				newerThanThisApp: compareVersions(entry.version, __APP_VERSION__) > 0,
				...notes,
				appVersion: __APP_VERSION__,
				updateReady: update,
				versions: releases.slice(0, 20).map(({ version }) => version)
			} as Record<string, Json>
		};
	},

	/** Studio's Restart to update or Update now, after the user approves it. The reload ends this connection. */
	async install_app_update(args, signal, _session, clientName) {
		await ready(signal);
		const update = await readyUpdate();
		checkAbort(signal);
		if (!update)
			throw new AgentError(
				'No update is ready to install. get_release_notes shows when one is.',
				'not_ready'
			);
		if (update.version !== args.version)
			throw new AgentError(
				`The ready update is ${update.version}, not ${String(args.version)}. Ask the user about ${update.version}.`,
				'not_ready'
			);
		const blocked = () => {
			const reason = updateBlocked();
			if (reason)
				throw new AgentError(
					typeof reason === 'string' ? reason : (englishMessage(reason) ?? reason.key),
					'busy'
				);
		};
		blocked();
		await confirmIrreversible(
			message('toolbar.updateToVVersion', { version: update.version }),
			clientName,
			signal
		);
		checkAbort(signal);
		blocked();
		if (update.kind === 'desktop') {
			const { invoke } = await import('../../desktop/native.ts');
			try {
				// The shell checks the staged update again, then asks Studio to save and restart.
				await invoke('desktop_authorize_update_restart');
			} catch (error) {
				throw new AgentError(
					error === 'update_changed' || error === 'update_unavailable'
						? 'The ready update changed. Call get_release_notes again.'
						: 'PixelDoll could not restart to update. Ask the user to use Restart to update in Settings > About.',
					error === 'update_changed' || error === 'update_unavailable' ? 'not_ready' : 'failed'
				);
			}
		} else requestUpdate();
		return {
			data: {
				result: 'restarting',
				...update,
				note: 'PixelDoll saves and restarts now, which ends this connection. Reconnect and call get_account_status to see the new version.'
			}
		};
	}
};
