// Cloud Sync for AI apps: status, a sync now, the setup reminder, the conflict and version choices Settings › Cloud
// Sync offers, Cloud Recovery, a downloaded cloud folder import, disconnecting, rebuilding or deleting the cloud copy,
// and starting the user's sign-in. A choice reaches the user's other devices, so the user approves each one in PixelDoll
// first, where Studio asks; a sign-in is approved there and finished by the user, who picks the account. Nothing here
// returns a token, an account email or a provider folder ID.
import { get as readStore } from 'svelte/store';
import { t } from 'whisper-i18n/svelte';
import { message } from '../../lib/message.ts';
import { displayDate, displayNestedMessage } from '../../lib/i18n.ts';
import { sha256 } from '../../lib/image/hash.ts';
import { syncConfigured } from '../../lib/sync/config.ts';
import { signInConfigured, type SignInProvider } from '../../lib/sync/auth/auth.ts';
import { isDesktop } from '../../lib/renderer.ts';
import { app } from '../../lib/app.svelte.ts';
import type { CloudState } from '../../lib/sync/client.ts';
import type { ConflictNote } from '../../lib/sync/core/engine.ts';
import { conflictChoices } from '../../lib/sync/core/merge.ts';
import {
	cloudSyncReminderOff,
	enableCloudSyncReminders,
	stopCloudSyncReminders
} from '../cloudSyncReminder.svelte.ts';
import { clearCloudSignInRecovery } from '../cloudSyncAttention.svelte.ts';
import { refreshRecentlyDeleted, store, updateBlocker } from '../state.svelte.ts';
import { recoveredName } from '../cloudRecoveryName.ts';
import { ready } from './activity.ts';
import type { CallContext } from './callContext.ts';
import {
	AgentError,
	checkAbort,
	cleanClientName,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { plain } from './delivery.ts';
import { confirmIrreversible } from './paid/approval.ts';

const MAX_CONFLICTS = 50;
const MAX_REVISIONS = 20;
const MAX_RECOVERY = 50;
/** Cloud Recovery pages through at most this many versions to find the one an agent named. */
const MAX_RECOVERY_PAGES = 25;
export const OPEN_CLOUD = {
	tool: 'open_studio',
	why: 'Show the user Cloud Sync.',
	args: { screen: 'cloud' }
};
const PROVIDER_NAMES = { google: 'Google Drive', dropbox: 'Dropbox', github: 'GitHub' } as const;

export async function client(signal: AbortSignal) {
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

/** The providers connect_cloud_sync can sign in to here. */
async function connectable(): Promise<SignInProvider[]> {
	if (!syncConfigured()) return [];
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
	// The sync engine keeps the version this replaces in history, so applying that one undoes this. Only a team library
	// asks first: there it replaces the current version for other people too.
	if (state.provider === 'github')
		await confirmIrreversible(
			message('desktop.syncPurpose.restore', {
				character: characterName(characterId),
				date: revision.at
					? displayDate(revision.at, { dateStyle: 'medium', timeStyle: 'short' })
					: t('cloudSync.restore.unknownTime')
			}),
			clientName,
			signal,
			'recoverable'
		);
	checkAbort(signal);
	if (!(await sync.restoreVersion(characterId, revision.id)))
		throw new AgentError(
			'Nothing changed: the version, the connection or the character changed, or the character has unsaved edits. Call get_sync_status.',
			'not_ready'
		);
	return {
		data: {
			characterId,
			revisionId: revision.id,
			restored: true,
			note: 'The replaced version is kept in its history: get_sync_status characterId lists it to apply back.'
		}
	};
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
			`${PROVIDER_NAMES[provider]} sign-in is not available in this app.`,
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
	else {
		const pages = await import('../../desktop/hostPages.ts');
		const context = await pages.pageRoute(signal);
		const ended = context && (await signInOnPage(context, sync, provider, clientName, signal));
		if (ended) return signInResult(provider, ended);
	}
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
		const keyLost = !!app.key && !app.remembered;
		clearCloudSignInRecovery();
		await sync.connect(provider);
		return {
			data: {
				provider,
				outcome: 'leaving',
				warning: `This tab is going to the sign-in page and reloads when the user returns. Calls in flight here end.${keyLost ? ' The PixelLab key was not remembered, so the user must connect PixelLab again after the reload.' : ''}`,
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
	return signInResult(provider, ended);
};

type Sync = typeof import('../../lib/sync/client.ts');
type SignInOutcome = Awaited<ReturnType<Sync['nextSignIn']>>;

/** Desktop, with an AI app that opens URLs: the AI app opens PixelDoll's one-time launcher on this computer, which
 *  sends the system browser to the provider's consent page; the sign-in returns through pixeldoll://oauth without
 *  PixelDoll's window. The AI app's question names it and the purpose, as the window's sign-in approval does, and the
 *  provider's consent page is where the user decides. Undefined when the AI app could not open it, so the window asks. */
async function signInOnPage(
	context: CallContext,
	sync: Sync,
	provider: SignInProvider,
	clientName: string | undefined,
	signal: AbortSignal
): Promise<SignInOutcome | undefined> {
	const pages = await import('../../desktop/hostPages.ts');
	const { questionText, requesterName } = await import('./paid/hostForms.ts');
	const waiting = new AbortController();
	const stop = () => waiting.abort(signal.reason);
	signal.addEventListener('abort', stop, { once: true });
	const outcome = sync.nextSignIn(waiting.signal);
	// This wait ends with an abort whenever the page route does not finish, which is not the failure to report.
	outcome.catch(() => {});
	let ticket: string | undefined;
	try {
		clearCloudSignInRecovery();
		const page = await pages.openSignInPage(await sync.signInLink(provider));
		ticket = page.ticket;
		const app = requesterName(cleanClientName(clientName) ?? 'AI app');
		const opened = await pages.askToOpen(
			context,
			questionText([
				t('desktop.signInTitle'),
				t('desktop.requestFrom', { app }),
				displayNestedMessage(
					message('desktop.syncPurpose.connect', { provider: PROVIDER_NAMES[provider] })
				),
				t('desktop.signInScope', { app })
			]),
			page.url,
			signal
		);
		if (opened === 'window') {
			waiting.abort();
			return undefined;
		}
		return await outcome;
	} catch (error) {
		waiting.abort();
		checkAbort(signal);
		throw error;
	} finally {
		signal.removeEventListener('abort', stop);
		if (ticket) pages.closePage(ticket);
	}
}

function signInResult(provider: SignInProvider, ended: SignInOutcome): ToolResult {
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
}

/** Where the cloud copy is, as the user's own prompt names it. Only PixelDoll shows it: no result carries the email. */
function destinationOf(state: CloudState) {
	return state.provider === 'github'
		? [state.repository, state.folder].filter(Boolean).join(' · ')
		: PROVIDER_NAMES[state.provider!] + (state.email ? ' · ' + state.email : '');
}

/** The Settings dialogs' check: the same provider, account and library as when the user was asked. */
const sameTarget = (a: CloudState, b: CloudState) =>
	a.provider === b.provider &&
	a.account === b.account &&
	a.repository === b.repository &&
	a.folder === b.folder;

const localCharacters = () => store.projects.filter((entry) => !entry.demo && !entry.dev);

const manage_or_delete_cloud_copy: ToolHandler = async (args, signal, _session, clientName) => {
	if (!syncConfigured())
		throw new AgentError('Cloud Sync is not available in this app.', 'unsupported');
	const { sync, state: connected } = await client(signal);
	let state = connected;
	const action = args.action as 'disconnect' | 'rebuild' | 'delete';
	if (!state.provider) throw new AgentError('Cloud Sync is not connected.', 'not_ready');
	if (action === 'rebuild') {
		if (state.readOnly)
			throw new AgentError('This team library is read-only on this device.', 'unsupported');
		if (state.status !== 'missing')
			throw new AgentError(
				'Rebuild is only for a cloud copy that went missing (get_sync_status state missing).',
				'not_ready'
			);
		if (!localCharacters().length)
			throw new AgentError('This device has no characters to rebuild the cloud copy from.');
	}
	if (action === 'delete') {
		if (state.provider === 'github')
			throw new AgentError(
				'A team library is managed in GitHub. Use action disconnect to stop syncing it here.',
				'unsupported'
			);
		if (state.error === sync.SYNC_LOCKS_REQUIRED)
			throw new AgentError(sync.SYNC_LOCKS_REQUIRED, 'unsupported');
	}
	// As in Settings, deleting is bound to the connection open when it was asked for.
	const remove = action === 'delete' ? sync.prepareCloudDeletion() : undefined;
	if (state.provider === 'dropbox') {
		await sync.loadAccountEmail();
		const { account, email } = readStore(sync.cloudSync);
		if (account === state.account) state = { ...state, email };
	}
	const destination = destinationOf(state);
	await confirmIrreversible(
		action === 'disconnect'
			? message('desktop.syncPurpose.disconnect', { destination })
			: action === 'rebuild'
				? message('desktop.syncPurpose.rebuild', { destination })
				: message('desktop.syncPurpose.deleteCloud', { destination }),
		clientName,
		signal,
		// Disconnecting keeps the cloud copy, so connecting again brings it back.
		action === 'disconnect' ? 'recoverable' : 'irreversible'
	);
	checkAbort(signal);
	const now = readStore(sync.cloudSync);
	if (!sameTarget(now, state) || (action === 'rebuild' && now.readOnly))
		throw new AgentError(
			'Nothing changed: the Cloud Sync connection changed while the user was asked. Call get_sync_status.',
			'not_ready'
		);
	if (action === 'disconnect') await sync.disconnect();
	else if (action === 'rebuild') await sync.rebuild();
	else await remove!();
	const after = readStore(sync.cloudSync);
	return { data: { action, connected: !!after.provider, state: after.status } };
};

/** Cloud Recovery bound to the library connected now, which must be writable, as in Settings. */
async function recovery(signal: AbortSignal) {
	if (!syncConfigured())
		throw new AgentError('Cloud Sync is not available in this app.', 'unsupported');
	const { sync, state } = await client(signal);
	requireWritable(state);
	return sync.openCloudRecovery();
}

const RECOVERY_CHANGED =
	'The character or the cloud connection changed. Call list_cloud_recovery again after manage_sync sync.';

const list_cloud_recovery: ToolHandler = async (args, signal): Promise<ToolResult> => {
	const session = await recovery(signal);
	const record = args.record as string | undefined;
	if (!record) {
		const listed = await session.records();
		checkAbort(signal);
		if (!listed) throw new AgentError(RECOVERY_CHANGED, 'not_ready');
		return {
			data: {
				deleted: listed.records.slice(0, MAX_RECOVERY).map(({ record, at, name }) => ({
					record,
					name: plain(name ?? '', 200),
					deletedAt: iso(at)
				})),
				truncated: listed.records.length > MAX_RECOVERY,
				incomplete: listed.incomplete
			}
		};
	}
	const page = await session.versions(
		record,
		(args.offset as number | undefined) ?? 0,
		args.head as string | undefined
	);
	checkAbort(signal);
	if (!page) throw new AgentError(RECOVERY_CHANGED, 'not_ready');
	return {
		data: {
			record,
			head: page.head,
			versions: page.versions.map(({ id, at, name, parts }) => ({
				versionId: id,
				at: iso(at),
				name: plain(name, 200),
				...(parts
					? {
							parts: parts.map(({ kind, id, name }) => ({
								kind,
								partId: id,
								name: plain(name, 200)
							}))
						}
					: {})
			})),
			nextOffset: page.more ?? null,
			incomplete: page.incomplete
		}
	};
};

const RECOVERY_REFUSALS = {
	stale: [RECOVERY_CHANGED, 'not_ready'],
	occupied: [
		'A character with this ID is on this device. Use restore copy to keep both.',
		'not_ready'
	],
	incompatible: [
		'This part no longer fits the character. Use restore copy to save the older character separately.',
		'not_ready'
	],
	unavailable: [
		'Some history or artwork of this version is unavailable. Try another version.',
		'failed'
	],
	alreadyCopied: [
		'A copy of this version was already created. Check list_characters or list_trash.',
		'not_ready'
	]
} as const;

const restore_from_cloud: ToolHandler = async (args, signal) => {
	const session = await recovery(signal);
	const record = args.record as string;
	const head = args.head as string;
	const what = args.restore as 'character' | 'copy' | 'item' | 'state';
	let version:
		{ id: string; name: string; parts?: { kind: string; id: string; name: string }[] } | undefined;
	let offset: number | undefined = 0;
	for (let pages = 0; !version && offset !== undefined && pages < MAX_RECOVERY_PAGES; pages++) {
		const page = await session.versions(record, offset, head);
		checkAbort(signal);
		if (!page) throw new AgentError(RECOVERY_CHANGED, 'not_ready');
		version = page.versions.find(({ id }) => id === args.versionId);
		offset = page.more;
	}
	if (!version)
		throw new AgentError(
			`No version "${String(args.versionId)}" of "${record}". list_cloud_recovery with record lists them.`,
			'not_found'
		);
	const part =
		what === 'item' || what === 'state'
			? version.parts?.find(({ kind, id }) => kind === what && id === args.partId)
			: undefined;
	if ((what === 'item' || what === 'state') && !part)
		throw new AgentError(
			`This version has no deleted ${what} "${String(args.partId)}". Use a partId from its parts.`,
			'not_found'
		);
	if (what === 'character' && version.parts)
		throw new AgentError(
			'This character is on this device. Restore one of its parts, or use restore copy.',
			'not_ready'
		);
	const copyName = what === 'copy' ? recoveredName(version.name) : undefined;
	const result = await session.restore(
		record,
		head,
		version.id,
		copyName
			? { copyName }
			: part
				? { part: { kind: part.kind as 'item' | 'state', id: part.id, name: part.name } }
				: 'character'
	);
	if (result !== 'restored') {
		const [text, code] = RECOVERY_REFUSALS[result];
		throw new AgentError(text, code);
	}
	void refreshRecentlyDeleted();
	return {
		data: {
			record,
			versionId: version.id,
			restored: what,
			...(part && { partId: part.id }),
			...(copyName && { name: plain(copyName, 200) })
		}
	};
};

const import_cloud_folder: ToolHandler = async (args, signal) => {
	await ready(signal);
	const { readAgentZip } = await import('../../desktop/agentFolder.ts');
	const zips: Uint8Array[] = [];
	for (const name of new Set(args.fileNames as string[])) {
		const { file } = await readAgentZip(name, signal);
		zips.push(new Uint8Array(await file.arrayBuffer()));
		checkAbort(signal);
	}
	const { importFolder } = await import('../../lib/sync/client.ts');
	const { SyncError } = await import('../../lib/sync/providers/types.ts');
	try {
		return { data: { added: await importFolder(zips) } };
	} catch (error) {
		if (error instanceof SyncError && error.code === 'update')
			throw new AgentError(
				'These files need a newer PixelDoll. The user updates the app.',
				'needs_user'
			);
		throw error;
	}
};

export const cloudTools: Record<string, ToolHandler> = {
	connect_cloud_sync,
	get_sync_status,
	manage_sync,
	resolve_sync_conflict,
	apply_sync_revision,
	manage_or_delete_cloud_copy,
	list_cloud_recovery,
	restore_from_cloud,
	import_cloud_folder
};
