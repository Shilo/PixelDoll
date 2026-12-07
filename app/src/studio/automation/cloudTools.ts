// Cloud Sync for AI apps: status, a sync now, the setup reminder, the conflict and version choices Settings › Cloud
// Sync offers, and starting the user's sign-in. A choice reaches the user's other devices, so the user approves each one
// in PixelDoll first; a sign-in is approved there and finished by the user, who picks the account. Disconnecting,
// rebuilding and deleting the cloud copy stay with the user (open_studio screen cloud).
// Nothing here returns a token, an account email or a provider folder ID.
import { get as readStore } from 'svelte/store';
import { t } from 'svelte-whisper';
import { message } from '../../lib/message.ts';
import { displayDate } from '../../lib/i18n.ts';
import { sha256 } from '../../lib/image/hash.ts';
import { syncConfigured } from '../../lib/sync/config.ts';
import { signInConfigured, type SignInProvider } from '../../lib/sync/auth/auth.ts';
import { desktopSignInSupported } from '../../desktop/native.ts';
import { isDesktop } from '../../lib/renderer.ts';
import type { CloudState } from '../../lib/sync/client.ts';
import type { ConflictNote } from '../../lib/sync/core/engine.ts';
import { conflictChoices } from '../../lib/sync/core/merge.ts';
import {
	cloudSyncReminderOff,
	enableCloudSyncReminders,
	stopCloudSyncReminders
} from '../cloudSyncReminder.svelte.ts';
import { clearCloudSignInRecovery } from '../cloudSyncAttention.svelte.ts';
import { store, updateBlocker } from '../state.svelte.ts';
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
const PROVIDER_NAMES: Record<SignInProvider, string> = {
	google: 'Google Drive',
	dropbox: 'Dropbox'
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
		throw new AgentError(
			'Cloud Sync is not connected. get_sync_status canConnect lists the providers connect_cloud_sync can start the user’s sign-in for.',
			'needs_user',
			[OPEN_CLOUD]
		);
	if (state.status === 'reconnect' || state.status === 'update')
		throw new AgentError(
			state.status === 'reconnect'
				? 'Cloud Sync needs the user to sign in again. get_sync_status canConnect shows whether connect_cloud_sync can start it.'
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

/** The providers connect_cloud_sync can sign in to here: configured, and on Desktop a shell that takes the sign-in back. */
async function connectable(): Promise<SignInProvider[]> {
	if (!syncConfigured() || (isDesktop() && !(await desktopSignInSupported()))) return [];
	return (Object.keys(PROVIDER_NAMES) as SignInProvider[]).filter((provider) =>
		signInConfigured(provider)
	);
}

const get_sync_status: ToolHandler = async (args, signal) => {
	const available = syncConfigured();
	if (!available) return { data: { available, connected: false, reminders: 'off' } };
	const { sync, state } = await client(signal);
	const canConnect = !state.provider || state.status === 'reconnect' ? await connectable() : [];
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
			...(canConnect.length && { canConnect }),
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

/** Why this tab cannot reload for a browser sign-in now, or undefined. */
function reloadRefusal() {
	const blocker = updateBlocker();
	if (blocker)
		throw new AgentError(
			`Signing in reloads this PixelDoll tab, which would interrupt work: ${blocker.message} Try again when the user is done.`,
			'busy'
		);
}

const connect_cloud_sync: ToolHandler = async (
	args,
	signal,
	_session,
	clientName
): Promise<ToolResult> => {
	const provider = args.provider as SignInProvider;
	if (!(await connectable()).includes(provider))
		throw new AgentError(
			isDesktop() && syncConfigured() && !(await desktopSignInSupported())
				? 'This PixelDoll Desktop cannot take a Cloud Sync sign-in back from the browser. The user updates the app.'
				: `${PROVIDER_NAMES[provider]} sign-in is not available in this app.`,
			'unsupported'
		);
	const { sync, state } = await client(signal);
	if (state.provider && state.status !== 'reconnect')
		throw new AgentError(
			'Cloud Sync is already connected. Disconnecting or switching stays with the user.',
			'not_ready',
			[OPEN_CLOUD]
		);
	if (state.provider && state.provider !== provider)
		throw new AgentError(
			`Cloud Sync needs the user to sign in to ${PROVIDER_NAMES[state.provider as SignInProvider] ?? state.provider} again. Switching providers stays with the user.`,
			'not_ready',
			[OPEN_CLOUD]
		);
	// Desktop opens the system browser and keeps this page; a browser tab leaves for the sign-in page.
	const reloads = !isDesktop();
	if (reloads) reloadRefusal();
	await confirmIrreversible(
		message(reloads ? 'desktop.syncPurpose.connectReload' : 'desktop.syncPurpose.connect', {
			provider: PROVIDER_NAMES[provider]
		}),
		clientName,
		signal,
		'signIn'
	);
	checkAbort(signal);
	if (reloads) {
		reloadRefusal();
		clearCloudSignInRecovery();
		await sync.connect(provider);
		return {
			data: {
				provider,
				outcome: 'leaving',
				warning:
					'This tab is going to the sign-in page and reloads when the user returns. Calls in flight here end.',
				next: [
					{
						tool: 'get_sync_status',
						why: 'After the tab reloads and the tools are back, check whether the user connected.'
					}
				]
			}
		};
	}
	// Wait from before the sign-in starts, so a fast return is not missed; stop waiting if it never starts.
	const waiting = new AbortController();
	const stop = () => waiting.abort(signal.reason);
	signal.addEventListener('abort', stop, { once: true });
	const outcome = sync.nextSignIn(waiting.signal);
	let ended: Awaited<typeof outcome>;
	try {
		clearCloudSignInRecovery();
		await sync.connect(provider);
		ended = await outcome;
	} catch (error) {
		waiting.abort();
		// The wait ends with this abort, which is not the failure to report.
		outcome.catch(() => {});
		checkAbort(signal);
		throw error;
	} finally {
		signal.removeEventListener('abort', stop);
	}
	if ('connected' in ended) return { data: { provider, outcome: 'connected' } };
	if ('declined' in ended)
		throw new AgentError(
			'The user canceled the sign-in, so Cloud Sync is not connected. Ask the user before trying again.',
			'needs_user'
		);
	throw new AgentError(
		`The sign-in did not finish: ${plain(ended.failed, 200)} Call get_sync_status.`,
		'not_ready'
	);
};

export const cloudTools: Record<string, ToolHandler> = {
	connect_cloud_sync,
	get_sync_status,
	manage_sync,
	resolve_sync_conflict,
	apply_sync_revision
};
