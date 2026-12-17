import { t } from 'whisper-i18n/svelte';
import type { AgentZipCommit } from '../../desktop/agentFolder.ts';
import { isDesktop } from '../../desktop/native.ts';
import { app } from '../../lib/app.svelte.ts';
import { keyForms, sanitize, scrubText } from '../../lib/debug/sanitize.ts';
import { sha256 } from '../../lib/image/hash.ts';
import { LocalizedError } from '../../lib/message.ts';
import { readSavedKey } from '../../lib/shared-auth.ts';
import { inspectIncompatible } from '../../lib/store/incompatible-archive.ts';
import {
	downloadArchivedBackup,
	exportBackup,
	listArchiveDownloads,
	planRestore,
	readRestoreSource,
	restoreCharacters,
	RestoreChangedError,
	type RestorePlan
} from '../../lib/store/backup.ts';
import { MAX_ZIP_BYTES } from '../../lib/store/zip.ts';
import { noteLibraryBackup } from '../lastBackup.svelte.ts';
import { prepareWorkspaceExport, refreshRestoredLibrary } from '../state.svelte.ts';
import { ready } from './activity.ts';
import { AgentError, checkAbort, UUID_V4, type Json, type ToolHandler } from './contract.ts';
import { deliveryOf, plain } from './delivery.ts';

const PLAN_TTL_MS = 5 * 60_000;
const MAX_PENDING_PLANS = 4;
const MAX_RESULT_LIST_BYTES = 12 * 1024;
interface PendingRestore {
	id: string;
	expiresAt: number;
	timer: ReturnType<typeof setTimeout>;
	plan: RestorePlan;
	commit?: AgentZipCommit;
}
const pending = new Map<string, PendingRestore>();
const keys = () => [app.key, readSavedKey()];

function desktopSession(session: string | undefined): string {
	if (!isDesktop() || !session)
		throw new AgentError(
			'Library backup tools require a PixelDoll desktop MCP session.',
			'unsupported'
		);
	return session;
}

function forget(session: string) {
	const previous = pending.get(session);
	if (previous) clearTimeout(previous.timer);
	pending.delete(session);
}

export function revokeBackupPlans(session?: string) {
	if (session === undefined) {
		for (const owner of pending.keys()) forget(owner);
	} else forget(session);
}

const missingPlan = () =>
	new AgentError(
		'This restore plan is unavailable. Preview the backup again in this session.',
		'not_found'
	);

/** Extra room for the MCP envelope and its JSON-escaped text copy. */
function resultList(rows: readonly unknown[], forms: readonly string[]): Json[] {
	const encoder = new TextEncoder();
	const shown: Json[] = [];
	let bytes = 2;
	for (const row of rows) {
		const safe = sanitize(row, forms);
		bytes += encoder.encode(JSON.stringify(safe)).length + 1;
		if (bytes > MAX_RESULT_LIST_BYTES) break;
		shown.push(safe);
	}
	return shown;
}

export const previewLibraryBackup: ToolHandler = async (args, signal, session) => {
	const owner = desktopSession(session);
	if (!pending.has(owner) && pending.size >= MAX_PENDING_PLANS)
		throw new AgentError(
			'Several backup previews are pending. Wait for one to expire or finish.',
			'busy'
		);
	await ready(signal);
	const folderZip =
		typeof args.fileName === 'string'
			? await (await import('../../desktop/agentFolder.ts')).readAgentZip(args.fileName, signal)
			: undefined;
	const file =
		folderZip?.file ??
		(await (await import('../../desktop/localImportPicker.ts')).pickLocalBackupZip(signal));
	checkAbort(signal);
	if (!file) throw new AgentError('The backup selection was canceled in PixelDoll.', 'canceled');
	if (file.size > MAX_ZIP_BYTES)
		throw new LocalizedError(
			'Choose a backup ZIP no larger than 64 MB.',
			'librarySettings.tooLarge'
		);
	let bytes: Uint8Array<ArrayBuffer>;
	try {
		bytes = new Uint8Array(await file.arrayBuffer());
	} catch (error) {
		checkAbort(signal);
		if (error instanceof DOMException && error.name === 'NotReadableError')
			throw new AgentError(
				'The backup ZIP could not be read. Check that it is available and preview it again.',
				'not_ready'
			);
		throw error;
	}
	checkAbort(signal);
	const archiveSha256 = folderZip && (await sha256(bytes));
	checkAbort(signal);
	const source = await readRestoreSource(bytes, keys());
	const archivedRecords = (source.archives ?? []).reduce((sum, { count }) => sum + count, 0);
	checkAbort(signal);
	const plan = await planRestore(source);
	checkAbort(signal);
	const counts = { add: 0, copy: 0, skip: 0, blocked: 0 };
	for (const entry of plan.entries) counts[entry.action]++;
	const forms = keyForms(keys());
	const entries = resultList(
		plan.entries.map(({ id, name, action, match }) => ({
			id,
			name,
			action,
			...(match && { match })
		})),
		forms
	);
	const warnings = resultList(plan.warnings, forms);
	const blockers = resultList(plan.blockers, forms);
	const planId = crypto.randomUUID();
	const expiresAt = Date.now() + PLAN_TTL_MS;
	if (!pending.has(owner) && pending.size >= MAX_PENDING_PLANS)
		throw new AgentError(
			'Several backup previews are pending. Wait for one to expire or finish.',
			'busy'
		);
	forget(owner);
	pending.set(owner, {
		id: planId,
		expiresAt,
		plan,
		commit: folderZip?.commit,
		timer: setTimeout(() => forget(owner), PLAN_TTL_MS)
	});
	return {
		data: {
			planId,
			...(archiveSha256 && { archiveSha256 }),
			expiresAt,
			counts,
			archivedRecords,
			unreadable: source.unreadable,
			trimmedHistory: source.trimmed,
			entries,
			warnings,
			blockers,
			detailsTruncated:
				entries.length < plan.entries.length ||
				warnings.length < plan.warnings.length ||
				blockers.length < plan.blockers.length
		}
	};
};

export const restoreLibraryBackup: ToolHandler = async (args, signal, session) => {
	const owner = desktopSession(session);
	checkAbort(signal);
	const reviewed = pending.get(owner);
	if (!reviewed || args.planId !== reviewed.id) throw missingPlan();
	const keepArchived = args.keepArchived === true;
	if (keepArchived && !reviewed.plan.source.archives?.length)
		throw new AgentError('This backup holds no archived data. Omit keepArchived.', 'invalid');
	forget(owner);
	const beforeWrite = () => {
		checkAbort(signal);
		if (Date.now() >= reviewed.expiresAt) throw missingPlan();
	};
	const save = () => {
		beforeWrite();
		return restoreCharacters(reviewed.plan, {
			keepArchived,
			keys: keys(),
			copyName: (name) => t('librarySettings.restoredName', { name }),
			beforeWrite
		});
	};
	let result;
	try {
		if (reviewed.commit) beforeWrite();
		result = reviewed.commit ? await reviewed.commit(save, signal) : await save();
	} catch (error) {
		if (error instanceof RestoreChangedError)
			throw new AgentError(
				'Your library changed. Preview the backup again before restoring.',
				'not_ready'
			);
		if (
			reviewed.commit &&
			error instanceof AgentError &&
			(error.code === 'needs_user' || error.code === 'not_ready')
		) {
			checkAbort(signal);
			throw new AgentError(
				'Preview the backup again using the current approved folder. If access is unavailable, ask the user to reconnect or choose the folder in Settings > AI apps.',
				error.code
			);
		}
		throw error;
	}
	if (result.added.length) await refreshRestoredLibrary();
	const added = resultList(result.added, keyForms(keys()));
	return {
		data: {
			added,
			addedCount: result.added.length,
			...(keepArchived && {
				archivedKept: reviewed.plan.source.archives!.reduce((sum, { count }) => sum + count, 0)
			}),
			detailsTruncated: added.length < result.added.length
		}
	};
};

async function buildLibraryBackup(signal: AbortSignal) {
	await ready(signal);
	await prepareWorkspaceExport();
	checkAbort(signal);
	const credentials = keys();
	const { bytes, characters, hasOmissions } = await exportBackup(credentials);
	checkAbort(signal);
	const date = new Date().toISOString().slice(0, 10);
	return {
		artifact: { bytes, filename: `pixeldoll-${date}.backup.zip`, kind: 'zip' as const },
		characters,
		hasOmissions,
		credentials
	};
}

/** Archived data packs in the order Settings > Library lists them: this device's, then the retained ones. */
async function archivedPacks() {
	const { localCount, retainedIds } = await listArchiveDownloads();
	return [...(localCount ? [undefined] : []), ...retainedIds];
}

/** How many archived data packs a full backup's result can point the agent to. */
async function packCount(): Promise<Record<string, Json>> {
	const count = (await archivedPacks()).length;
	return count ? { archivedPacks: count } : {};
}

/** Archived data pack `number` (1-based), as Settings > Library > Download archived data saves it. */
async function buildArchivedPack(number: number, signal: AbortSignal) {
	await ready(signal);
	const packs = await archivedPacks();
	checkAbort(signal);
	if (number > packs.length)
		throw new AgentError(
			packs.length
				? `There are ${packs.length} archived data packs. Choose archive 1 to ${packs.length}.`
				: 'This library holds no archived data.',
			'not_found'
		);
	const id = packs[number - 1];
	const credentials = keys();
	const bytes = await downloadArchivedBackup(credentials, id);
	checkAbort(signal);
	if (!bytes)
		throw new AgentError('The archived data changed. Try again to see what is left.', 'not_ready');
	const { counts, missing } = await inspectIncompatible(bytes, credentials);
	checkAbort(signal);
	// Studio numbers only the retained packs after this device's own.
	const shown = id === undefined ? undefined : packs[0] === undefined ? number - 1 : number;
	const date = new Date().toISOString().slice(0, 10);
	return {
		artifact: {
			bytes,
			filename: `pixeldoll-${date}${shown ? `-${shown}` : ''}.archived.zip`,
			kind: 'zip' as const
		},
		characters: counts.total,
		hasOmissions: missing.length > 0,
		credentials
	};
}

export const exportLibraryBackup: ToolHandler = async (args, signal, session, clientName) => {
	desktopSession(session);
	const requestId = args.requestId as string | undefined;
	const archive = args.archive as number | undefined;
	const readAt = Date.now();
	const build = () =>
		archive === undefined ? buildLibraryBackup(signal) : buildArchivedPack(archive, signal);
	if (args.delivery === 'folder') {
		if (!requestId || !UUID_V4.test(requestId))
			throw new AgentError('Folder delivery requires a UUID v4 requestId.', 'invalid');
		const { approvedBackupFolder, recoverBackupZip, writeBackupZip } =
			await import('../../desktop/agentExport.ts');
		const grant = await approvedBackupFolder();
		const request = {
			id: requestId.toLowerCase(),
			// Bind to the tool and delivery arguments, independent of the library snapshot.
			fingerprint: await sha256(
				archive === undefined
					? 'export_library_backup:folder:v1'
					: `export_library_backup:archive:${archive}:v1`
			)
		};
		checkAbort(signal);
		const recovered = await recoverBackupZip(grant.id, request);
		checkAbort(signal);
		let saved;
		let credentials: string[] = [];
		if (recovered) saved = recovered;
		else {
			const backup = await build();
			credentials = backup.credentials;
			saved = await writeBackupZip(
				grant.id,
				backup.artifact.filename,
				backup.artifact.bytes,
				signal,
				request,
				{ characters: backup.characters, hasOmissions: backup.hasOmissions }
			);
		}
		if (archive === undefined) noteLibraryBackup(readAt);
		const forms = keyForms([...credentials, ...keys()]);
		return {
			data: {
				result: 'saved',
				requestId: scrubText(request.id, forms),
				...saved,
				filename: scrubText(saved.filename, forms),
				folder: plain(grant.name, 200),
				...(archive === undefined && (await packCount())),
				...deliveryOf('verified')
			}
		};
	}
	if (requestId !== undefined)
		throw new AgentError('A requestId requires folder delivery.', 'invalid');
	const { saveArtifact, savePicker } = await import('../../desktop/artifactSave.ts');
	const picker = savePicker();
	const { artifact, characters, hasOmissions, credentials } = await build();
	const saved = await saveArtifact(picker, artifact, signal, clientName);
	if (archive === undefined) noteLibraryBackup(readAt);
	return {
		data: {
			result: 'saved',
			filename: scrubText(saved.filename, keyForms([...credentials, ...keys()])),
			sizeBytes: saved.sizeBytes,
			characters,
			hasOmissions,
			...(archive === undefined && (await packCount())),
			...deliveryOf('verified')
		}
	};
};
