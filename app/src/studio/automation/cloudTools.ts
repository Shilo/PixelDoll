// Cloud Sync for AI apps: status, a sync now, the setup reminder, and the conflict and version choices Settings › Cloud
// Sync offers. A choice reaches the user's other devices, so the user approves each one in PixelDoll first. Connecting,
// reconnecting, disconnecting, rebuilding and deleting the cloud copy stay with the user (open_studio screen cloud).
// Nothing here returns a token, an account email or a provider folder ID.
import { get as readStore } from 'svelte/store';
import { t } from 'svelte-whisper';
import { message } from '../../lib/message.ts';
import { displayDate } from '../../lib/i18n.ts';
import { sha256 } from '../../lib/image/hash.ts';
import { syncConfigured } from '../../lib/sync/config.ts';
import type { CloudState } from '../../lib/sync/client.ts';
import type { ConflictNote } from '../../lib/sync/core/engine.ts';
import { conflictChoices } from '../../lib/sync/core/merge.ts';
import {
	cloudSyncReminderOff,
	enableCloudSyncReminders,
	stopCloudSyncReminders
} from '../cloudSyncReminder.svelte.ts';
import { store } from '../state.svelte.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { plain } from './delivery.ts';
import { confirmIrreversible } from './paid/approval.ts';

const MAX_CONFLICTS = 50;
const MAX_REVISIONS = 20;
const OPEN_CLOUD = {
	tool: 'open_studio',
	why: 'Show the user Cloud Sync.',
	args: { screen: 'cloud' }
};

async function client(signal: AbortSignal) {
	await ready(signal);
	const sync = await import('../../lib/sync/client.ts');
	await sync.start();
	checkAbort(signal);
	return { sync, state: readStore(sync.cloudSync) };
}

const iso = (at: number | undefined) => (at ? new Date(at).toISOString() : null);
const characterName = (id: string) => store.projects.find((entry) => entry.id === id)?.name ?? '';
const conflictIdOf = async (note: ConflictNote) =>
	(await sha256((await import('../cloudConflicts.ts')).conflictKey(note))).slice(0, 24);

/** The connection a conflict or version choice writes through, refused with what the user must do otherwise. */
function requireWritable(state: CloudState) {
	if (!state.provider)
		throw new AgentError('Cloud Sync is not connected. Only the user connects it.', 'needs_user', [
			OPEN_CLOUD
		]);
	if (state.status === 'reconnect' || state.status === 'update')
		throw new AgentError(
			state.status === 'reconnect'
				? 'Cloud Sync needs the user to sign in again.'
				: 'The cloud copy needs a newer PixelDoll. The user updates the app.',
			'needs_user',
			state.status === 'reconnect' ? [OPEN_CLOUD] : []
		);
	if (state.readOnly)
		throw new AgentError(
			'This team library is read-only on this device, so nothing changed.',
			'unsupported'
		);
}

async function openConflicts(sync: typeof import('../../lib/sync/client.ts')) {
	const { conflictTarget, canKeepBoth } = await import('../cloudConflicts.ts');
	const out: Record<string, Json>[] = [];
	for (const [characterId, notes] of await sync.conflicts())
		for (const note of notes) {
			const { kind, name } = conflictTarget(note);
			out.push({
				characterId,
				character: plain(characterName(characterId), 200),
				conflictId: await conflictIdOf(note),
				kind,
				...(name && { name: plain(name, 200) }),
				otherIsDeletion: conflictChoices(note).other === undefined,
				keepBoth: canKeepBoth(note)
			});
		}
	return out;
}

async function revisionsOf(sync: typeof import('../../lib/sync/client.ts'), characterId: string) {
	return (await sync.versions(characterId)).filter((entry) => !entry.current && !entry.deleted);
}

async function github(): Promise<Json> {
	const { githubSession } = await import('../../lib/sync/github-connection.ts');
	const session = await githubSession();
	return session ? { signedIn: true, login: plain(session.login, 100) } : { signedIn: false };
}

const get_sync_status: ToolHandler = async (args, signal) => {
	const available = syncConfigured();
	if (!available) return { data: { available, connected: false, reminders: 'off' } };
	const { sync, state } = await client(signal);
	const characterId = args.characterId as string | undefined;
	const connected = !!state.provider;
	const conflicts = connected && !state.readOnly ? await openConflicts(sync) : [];
	const revisions =
		connected && characterId ? (await revisionsOf(sync, characterId)).slice(0, MAX_REVISIONS) : [];
	checkAbort(signal);
	return {
		data: {
			available,
			connected,
			...(connected && {
				provider: state.provider!,
				...(state.provider === 'github' && {
					teamLibrary: {
						repository: plain(state.repository ?? '', 200),
						folder: plain(state.folder ?? '', 200),
						readOnly: !!state.readOnly
					}
				}),
				state: state.status,
				...(state.status === 'failed' && state.error && { error: plain(state.error, 200) }),
				...(state.failedRecord && { failedCharacterId: state.failedRecord }),
				lastSyncedAt: iso(state.syncedAt),
				waitingToUpload: sync.waitingToUpload(),
				...(state.status === 'syncing' && {
					uploaded: state.uploaded ?? 0,
					downloaded: state.downloaded ?? 0
				}),
				cloudFull: state.status === 'cloud-full',
				conflicts: conflicts.slice(0, MAX_CONFLICTS),
				conflictsTruncated: conflicts.length > MAX_CONFLICTS
			}),
			...(characterId && {
				characterId,
				revisions: revisions.map(({ id, at }) => ({ revisionId: id, at: iso(at) }))
			}),
			reminders: cloudSyncReminderOff() ? 'off' : 'on',
			github: await github()
		}
	};
};

const manage_sync: ToolHandler = async (args, signal): Promise<ToolResult> => {
	if (args.action === 'reminders_on' || args.action === 'reminders_off') {
		await ready(signal);
		if (args.action === 'reminders_on') enableCloudSyncReminders();
		else stopCloudSyncReminders();
		return { data: { reminders: args.action === 'reminders_on' ? 'on' : 'off' } };
	}
	if (!syncConfigured())
		throw new AgentError('Cloud Sync is not available in this app.', 'unsupported');
	const { sync, state } = await client(signal);
	requireWritable({ ...state, readOnly: false });
	// The same sync Settings runs: Retry after a failure, otherwise Sync now.
	await (state.status === 'failed' ? sync.retrySync() : sync.syncNow());
	checkAbort(signal);
	const after = readStore(sync.cloudSync);
	return {
		data: {
			state: after.status,
			lastSyncedAt: iso(after.syncedAt),
			conflicts: after.conflicts,
			...(after.status === 'failed' && after.error && { error: plain(after.error, 200) })
		}
	};
};

const resolve_sync_conflict: ToolHandler = async (args, signal, _session, clientName) => {
	if (!syncConfigured())
		throw new AgentError('Cloud Sync is not available in this app.', 'unsupported');
	const { sync, state } = await client(signal);
	requireWritable(state);
	const characterId = args.characterId as string;
	const conflictId = args.conflictId as string;
	const { conflictTarget, canKeepBoth, settleConflict } = await import('../cloudConflicts.ts');
	let note: ConflictNote | undefined;
	for (const candidate of (await sync.conflicts()).get(characterId) ?? [])
		if ((await conflictIdOf(candidate)) === conflictId) note = candidate;
	if (!note)
		throw new AgentError(
			`No open conflict "${conflictId}" for "${characterId}". get_sync_status lists open conflicts.`,
			'not_found'
		);
	const keep = args.keep === 'this' ? 'live' : (args.keep as 'other' | 'both');
	const deletion = conflictChoices(note).other === undefined;
	if (keep === 'both' && !canKeepBoth(note))
		throw new AgentError('Keep both is not offered for this conflict. Choose this or other.');
	const { kind, name } = conflictTarget(note);
	await confirmIrreversible(
		message(
			keep === 'live'
				? 'desktop.syncPurpose.keepThis'
				: keep === 'both'
					? 'desktop.syncPurpose.keepBoth'
					: deletion
						? 'desktop.syncPurpose.keepDeletion'
						: 'desktop.syncPurpose.keepOther',
			// As Settings names it: the character, then the item or field.
			{
				what:
					kind === 'character'
						? characterName(characterId)
						: `${characterName(characterId)} · ${name}`
			}
		),
		clientName,
		signal
	);
	checkAbort(signal);
	if (!(await settleConflict(characterId, note, keep)))
		throw new AgentError(
			'Nothing changed: the conflict, the connection or the character changed, or the character has unsaved edits. Call get_sync_status.',
			'not_ready'
		);
	return {
		data: {
			characterId,
			conflictId,
			kept: args.keep as string,
			resolved: true,
			conflictsLeft: readStore(sync.cloudSync).conflicts
		}
	};
};

const apply_sync_revision: ToolHandler = async (args, signal, _session, clientName) => {
	if (!syncConfigured())
		throw new AgentError('Cloud Sync is not available in this app.', 'unsupported');
	const { sync, state } = await client(signal);
	requireWritable(state);
	const characterId = args.characterId as string;
	const revision = (await revisionsOf(sync, characterId)).find(({ id }) => id === args.revisionId);
	if (!revision)
		throw new AgentError(
			`No earlier version "${String(args.revisionId)}" of "${characterId}". get_sync_status with characterId lists them.`,
			'not_found'
		);
	await confirmIrreversible(
		message('desktop.syncPurpose.restore', {
			character: characterName(characterId),
			date: revision.at
				? displayDate(revision.at, { dateStyle: 'medium', timeStyle: 'short' })
				: t('cloudSync.restore.unknownTime')
		}),
		clientName,
		signal
	);
	checkAbort(signal);
	if (!(await sync.restoreVersion(characterId, revision.id)))
		throw new AgentError(
			'Nothing changed: the version, the connection or the character changed, or the character has unsaved edits. Call get_sync_status.',
			'not_ready'
		);
	return { data: { characterId, revisionId: revision.id, restored: true } };
};

export const cloudTools: Record<string, ToolHandler> = {
	get_sync_status,
	manage_sync,
	resolve_sync_conflict,
	apply_sync_revision
};
