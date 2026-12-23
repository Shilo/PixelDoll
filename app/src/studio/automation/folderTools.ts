// An agent's inspection, preview, publish and management of the project folder the user linked for the open character.
// The agent never picks a folder: request_project_folder asks the user in PixelDoll, whose click opens the picker or the
// browser's permission prompt. Replacing conflicting files and unlinking need the user's approval in PixelDoll.
import { t } from 'whisper-i18n/svelte';
import {
	AgentError,
	noOpenCharacter,
	checkAbort,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { ready } from './activity.ts';
import { plain } from './delivery.ts';
import { confirmIrreversible } from './paid/approval.ts';
import { message } from '../../lib/message.ts';
import { keepable } from '../../lib/project-folder/layout.ts';
import { readExportSettings } from '../../lib/store/export-settings.ts';
import { characterName, doc, openingProjectId, store } from '../state.svelte.ts';
import {
	adoptMatchingFiles,
	checkFolderSupport,
	folderPath,
	keepProjectFolderFiles,
	leaveMatchingFiles,
	linkProjectFolder,
	loadFolderLink,
	previewFolderPublish,
	projectFolder,
	publishObserved,
	publishProjectFolder,
	reconnectProjectFolder,
	releaseKeptFiles,
	runtimePath,
	sheetsPath,
	setFolderAutoPublish,
	unlinkProjectFolder,
	type FolderPublishBinding,
	type PublishObservation
} from '../projectFolder.svelte.ts';
import { isBrowserToolSession } from '../../lib/renderer.ts';
import { folderPermission } from '../../lib/project-folder/folder.ts';
import type { FolderLink } from '../../lib/project-folder/links.ts';
import { isDesktop } from '../../lib/renderer.ts';
import type { Elicit } from './interactions.ts';
import type { Plan, PlanAction, PlanKind } from '../../lib/project-folder/plan.ts';

const MAX_FILES = 50;
const HASH = /^[0-9a-f]{64}$/;
const PLAN_TTL_MS = 5 * 60_000;
const MAX_PLANS = 32;
const plans = new Map<string, FolderPublishBinding & { session: string; expiresAt: number }>();
const REPLAN = 'Call plan_project_folder_publish again in this session before publishing.';

function issuePlan(binding: FolderPublishBinding, session: string) {
	const now = performance.now();
	for (const [id, plan] of plans) if (now >= plan.expiresAt) plans.delete(id);
	if (plans.size >= MAX_PLANS) plans.delete(plans.keys().next().value!);
	const id = crypto.randomUUID();
	const {
		characterId,
		linkedAt,
		destinationId,
		handle,
		subfolder,
		sheets,
		engine,
		auto,
		publishedAt
	} = binding.link;
	plans.set(id, {
		...binding,
		link: {
			characterId,
			linkedAt,
			destinationId,
			handle,
			subfolder,
			sheets,
			engine,
			auto,
			publishedAt
		},
		session,
		expiresAt: now + PLAN_TTL_MS
	});
	return id;
}

/** The bytes a conflict found, as the hash approval is bound to (or the marker for a missing file or a folder). Anything
 *  else is dropped rather than passed on. */
const foundOf = (found: string | undefined) =>
	found !== undefined && (HASH.test(found) || found === 'deleted' || found === 'not-a-file')
		? found
		: null;

function conflictsOf(conflicts: readonly PlanAction[]): Json {
	return {
		total: conflicts.length,
		truncated: conflicts.length > MAX_FILES,
		files: conflicts.slice(0, MAX_FILES).map((c) => ({
			path: plain(c.path, 300),
			reason: c.reason ?? null,
			found: foundOf(c.found)
		}))
	};
}

const REVIEW =
	'Ask the user: manage_project_folder keep_conflicts leaves them as they are; replace_conflicts overwrites them once the user approves.';
const PICK =
	'Only the user picks a folder or allows access: request_project_folder asks them in PixelDoll.';

function summarizePlan(plan: Plan): Record<string, Json> {
	const counts: Record<PlanKind, number> = {
		create: 0,
		unchanged: 0,
		foreign: 0,
		update: 0,
		restore: 0,
		conflict: 0,
		kept: 0
	};
	for (const action of plan.actions) counts[action.kind]++;
	const files = [
		...plan.conflicts,
		...plan.writes,
		...plan.actions.filter(
			({ kind }) => kind === 'unchanged' || kind === 'foreign' || kind === 'kept'
		)
	]
		.slice(0, MAX_FILES)
		.map(({ path, kind, found, reason }) => ({
			path: plain(path, 300),
			kind,
			...(reason && { reason, found: foundOf(found) })
		}));
	const conflict = plan.conflicts.length > 0;
	return {
		result: conflict ? 'conflict' : plan.writes.length ? 'ready' : 'unchanged',
		total: plan.actions.length,
		counts,
		truncated: plan.actions.length > MAX_FILES,
		files,
		...(conflict && { next: REVIEW })
	};
}

/** What a folder state means for the agent, with what to do next. */
function describe(end: PublishObservation): Record<string, Json> {
	switch (end.kind) {
		case 'done':
			return { state: 'up_to_date', kept: end.kept };
		case 'blocked':
			return {
				state: 'conflict',
				conflicts: conflictsOf(end.conflicts),
				next: REVIEW
			};
		case 'reconnect':
			return {
				state: 'reconnect',
				next: `The browser needs the user to allow the folder again (Reconnect). ${PICK}`
			};
		case 'missing':
			return {
				state: 'missing',
				next: `The linked folder is gone. ${PICK}`
			};
		case 'outdated':
			return {
				state: 'outdated',
				next: 'Another PixelDoll tab is newer. The user must reload this one.'
			};
		case 'unavailable':
			return {
				state: 'unavailable',
				next: 'The character is not saved or its artwork cannot be read yet. Try again shortly.'
			};
		case 'failed':
			return { state: 'failed', reason: end.reason };
		case 'taken':
		case 'overlap':
			return { state: end.kind, next: `The user can choose another folder. ${PICK}` };
		case 'superseded':
			return { state: 'link_changed', next: 'The folder link changed. Call get_project_folder.' };
		case 'stale_plan':
			return { state: 'stale_plan', next: REPLAN };
		case 'publishing':
			return { state: 'publishing' };
		case 'idle':
			return { state: 'idle' };
	}
}

/** The open character the agent named. A person who opened another character meanwhile must never see the agent act on
 *  the wrong one. */
async function openCharacter(args: Record<string, unknown>, signal: AbortSignal) {
	await ready(signal);
	const id = args.characterId;
	if (typeof id !== 'string' || id !== doc.id || openingProjectId())
		throw new AgentError(
			`"${String(id)}" is not the open character ("${doc.id}"). Call open_character first, so the user sees what is published.`,
			'invalid'
		);
	if (doc.error || !store.project) throw noOpenCharacter();
	return id;
}

/** The character's stored link, read fresh, while that character is still the open one. */
async function linkOf(id: string, signal: AbortSignal): Promise<FolderLink | null | 'unsupported'> {
	if ((await checkFolderSupport()) !== 'supported') return 'unsupported';
	await loadFolderLink(id);
	checkAbort(signal);
	if (doc.id !== id || openingProjectId())
		throw new AgentError('The open character changed. Call get_project_folder again.', 'invalid');
	const link = projectFolder.link;
	return link?.characterId === id ? link : null;
}

const shownPath = (path: string | null) => (path ? plain(path, 400) : null);
const shown = (link: FolderLink) => ({
	linkedAt: link.linkedAt,
	folder: plain(link.handle.name, 200),
	path: plain(folderPath(link), 400),
	runtime: shownPath(runtimePath(link)),
	sheets: shownPath(sheetsPath(link)),
	engine: link.engine,
	auto: link.auto,
	publishedAt: link.publishedAt ?? null
});

const folderUnavailable =
	'Use Export in Studio for a ZIP, or use Project folder in a supported browser with your character loaded there.';

async function access(link: FolderLink) {
	try {
		return await folderPermission(link.handle);
	} catch {
		return 'prompt'; // the browser could not say: treated as needing the user, as a publish does
	}
}

export const folderTools: Record<string, ToolHandler> = {
	async get_project_folder(args, signal): Promise<ToolResult> {
		const id = await openCharacter(args, signal);
		const link = await linkOf(id, signal);
		if (link === 'unsupported')
			return {
				data: { characterId: id, supported: false, linked: false, next: folderUnavailable }
			};
		if (!link)
			return {
				data: {
					characterId: id,
					supported: true,
					linked: false,
					next: PICK
				}
			};
		const permission = await access(link);
		checkAbort(signal);
		return {
			data: {
				characterId: id,
				supported: true,
				linked: true,
				link: shown(link),
				access: permission,
				...(projectFolder.offer?.linkedAt === link.linkedAt && {
					matchingFiles: projectFolder.offer.files.length
				}),
				...describe(
					permission !== 'granted' && projectFolder.status.kind === 'idle'
						? { kind: 'reconnect' }
						: projectFolder.status
				)
			}
		};
	},

	async plan_project_folder_publish(args, signal, session): Promise<ToolResult> {
		const characterId = await openCharacter(args, signal);
		const linkedAt = args.linkedAt as string;
		const end = await previewFolderPublish(characterId, linkedAt, signal);
		checkAbort(signal);
		const base = { characterId, linkedAt };
		switch (end.kind) {
			case 'planned':
				return {
					data: {
						...base,
						...summarizePlan(end.plan),
						...(session &&
							!isBrowserToolSession(session) &&
							end.plan.conflicts.length === 0 && { planId: issuePlan(end.binding, session) })
					}
				};
			case 'unsupported':
				return { data: { characterId, result: 'unsupported', next: folderUnavailable } };
			case 'not_linked':
				return {
					data: {
						characterId,
						result: 'not_linked',
						next: PICK
					}
				};
			case 'character_changed':
				throw new AgentError(
					'The open character changed. Call get_project_folder again.',
					'invalid'
				);
			case 'inputs_changed':
				throw new AgentError(
					'The character or export settings changed. Preview the publish again.',
					'not_ready'
				);
			case 'superseded':
				throw new AgentError(
					'The folder link changed. Call get_project_folder again.',
					'not_found'
				);
			case 'unsaved':
				return {
					data: {
						...base,
						result: 'unsaved',
						next: 'Check Studio for unsaved changes and preview the publish again after saving.'
					}
				};
			default: {
				const { state, ...detail } = describe(end);
				return { data: { ...base, result: state, ...detail } };
			}
		}
	},

	async publish_project_folder(args, signal, session): Promise<ToolResult> {
		if (!session || isBrowserToolSession(session))
			throw new AgentError('Project folder publishing requires an agent session.', 'unsupported');
		const id = await openCharacter(args, signal);
		checkAbort(signal);
		const planId = args.planId as string;
		const reviewed = plans.get(planId);
		if (
			!reviewed ||
			reviewed.session !== session ||
			reviewed.link.characterId !== id ||
			reviewed.link.linkedAt !== args.linkedAt ||
			performance.now() >= reviewed.expiresAt
		)
			return { data: { characterId: id, result: 'stale_plan', next: REPLAN } };
		plans.delete(planId);
		if ((await checkFolderSupport()) !== 'supported')
			return { data: { characterId: id, result: 'unsupported', next: folderUnavailable } };
		const end = await publishObserved(reviewed, signal);
		// A stop before committing the file writes reports cancellation. Once committed, report the actual outcome.
		if (signal.aborted && (!end || end.kind === 'idle')) checkAbort(signal);
		if (!end) return { data: { characterId: id, result: 'unsupported' } };
		const base = { characterId: id, link: shown(reviewed.link) };
		if (end.kind === 'done')
			return {
				data: {
					...base,
					result: end.already ? 'unchanged' : 'completed',
					written: end.written ?? 0,
					kept: end.kept
				}
			};
		if (end.kind === 'idle')
			return {
				data: {
					...base,
					result: 'stopped',
					next: 'Nothing was written: the link or character changed, or the Studio stopped it.'
				}
			};
		const { state, ...detail } = describe(end);
		return { data: { ...base, result: state, ...detail } };
	},

	/** Studio's project folder choices for an existing link. Each acts on the link the agent read, never a newer one. */
	async manage_project_folder(args, signal, _session, clientName): Promise<ToolResult> {
		const id = await openCharacter(args, signal);
		const link = await linkOf(id, signal);
		if (link === 'unsupported')
			return { data: { characterId: id, result: 'unsupported', next: folderUnavailable } };
		if (!link || link.linkedAt !== args.linkedAt)
			return {
				data: {
					characterId: id,
					result: link ? 'link_changed' : 'not_linked',
					next: link ? 'The folder link changed. Call get_project_folder.' : PICK
				}
			};
		const { linkedAt } = link;
		const where = plain(folderPath(link), 400);
		const action = args.action as string;
		const status = projectFolder.status;
		const conflicts =
			status.kind === 'blocked' && status.linkedAt === linkedAt ? status.conflicts : [];
		const offer = projectFolder.offer?.linkedAt === linkedAt ? projectFolder.offer : null;
		if ((action === 'keep_conflicts' || action === 'replace_conflicts') && !conflicts.length)
			throw new AgentError(
				'This folder has no conflicts to decide. Call get_project_folder.',
				'not_ready'
			);
		if ((action === 'adopt_matching' || action === 'leave_matching') && !offer)
			throw new AgentError('No matching files are waiting for an answer.', 'not_ready');
		switch (action) {
			case 'auto_on':
			case 'auto_off':
				await setFolderAutoPublish(action === 'auto_on');
				break;
			case 'unlink':
				await confirmIrreversible(
					message('desktop.folderPurpose.unlink', { folder: where }),
					clientName,
					signal,
					'recoverable'
				);
				checkAbort(signal);
				// The approval named this link: if another character or link is open by now, leave it alone.
				if (!(await unlinkProjectFolder(linkedAt)))
					return {
						data: {
							characterId: id,
							result: 'link_changed',
							next: 'The folder link changed while the user decided. Call get_project_folder.'
						}
					};
				break;
			case 'keep_conflicts': {
				const kept = conflicts.filter(keepable).map((c) => c.path);
				if (!kept.length)
					throw new AgentError(
						'These conflicts are folders or missing files, which cannot be kept. The user moves them, or replace_conflicts.',
						'needs_user'
					);
				await keepProjectFolderFiles(kept, linkedAt);
				break;
			}
			case 'replace_conflicts':
				// A folder where a file belongs cannot be replaced by a file: the user moves it.
				if (!conflicts.every((c) => c.reason !== 'folder' && c.found))
					throw new AgentError(
						'A folder sits where PixelDoll writes a file. The user moves it, then call get_project_folder.',
						'needs_user'
					);
				await confirmIrreversible(
					message('desktop.folderPurpose.replace', { count: conflicts.length, folder: where }),
					clientName,
					signal
				);
				checkAbort(signal);
				// Approves exactly the bytes listed: a file changed since then is reported again.
				await publishProjectFolder(new Map(conflicts.map((c) => [c.path, c.found!])), linkedAt);
				break;
			case 'adopt_matching':
				await adoptMatchingFiles();
				break;
			case 'leave_matching':
				await leaveMatchingFiles();
				break;
			case 'release_kept':
				await releaseKeptFiles();
				break;
		}
		const now = projectFolder.link?.linkedAt === linkedAt ? projectFolder.link : null;
		return {
			data: {
				characterId: id,
				action,
				linked: !!now,
				...(now && { link: shown(now) }),
				...describe(projectFolder.status)
			}
		};
	},

	/** Asks the user to link a folder for the open character, or to allow its linked folder again. PixelDoll shows who asks
	 *  and why; only the user's click there opens the picker or permission prompt, which the browser requires anyway. */
	async request_project_folder(args, signal, session, clientName): Promise<ToolResult> {
		const id = await openCharacter(args, signal);
		const link = await linkOf(id, signal);
		if (link === 'unsupported')
			return { data: { characterId: id, result: 'unsupported', next: folderUnavailable } };
		const reconnect = args.action === 'reconnect';
		if (reconnect && !link)
			return {
				data: { characterId: id, result: 'not_linked', next: 'Use action link instead.' }
			};
		if (reconnect && (await access(link!)) === 'granted')
			return { data: { characterId: id, result: 'unchanged', link: shown(link!) } };
		// Read before the prompt: the user's click must reach the picker without waiting for storage.
		const { engine } = await readExportSettings();
		checkAbort(signal);
		const { askForFolder } = await import('../../desktop/folderPrompt.ts');
		await askForFolder(
			{
				title: t('projectFolder.title'),
				action: t(reconnect ? 'projectFolder.reconnect' : 'projectFolder.choose'),
				subject: characterName(),
				help: t(reconnect ? 'projectFolder.status.reconnect' : 'projectFolder.hint'),
				reason: plain(String(args.reason), 300)
			},
			() => {
				// Studio links the open character: never another one the user opened while the prompt showed.
				if (doc.id !== id || openingProjectId())
					throw new AgentError(
						'The open character changed. Call get_project_folder again.',
						'invalid'
					);
				return reconnect ? reconnectProjectFolder(link!) : linkProjectFolder(engine);
			},
			signal,
			clientName
		);
		return linkedResult(id, link, reconnect, signal, session);
	}
};

/** request_project_folder's result once the user answered: what is linked now, and whether it changed. */
async function linkedResult(
	id: string,
	link: FolderLink | null,
	reconnect: boolean,
	signal: AbortSignal,
	session: string | undefined
): Promise<ToolResult> {
	const now = projectFolder.link?.characterId === id ? projectFolder.link : null;
	const changed = reconnect
		? !!now && now.linkedAt === link!.linkedAt && (await access(now)) === 'granted'
		: !!now && now.linkedAt !== link?.linkedAt;
	const { data } = await folderTools.get_project_folder({ characterId: id }, signal, session);
	return {
		data: {
			...(data as Record<string, Json>),
			result: changed ? (reconnect ? 'reconnected' : 'linked') : 'unchanged'
		}
	};
}

/** request_project_folder answered in the AI app's form, on a Desktop that grants project folders natively: the shell
 *  opens its own folder window, or checks a path the user typed, with no click inside PixelDoll. A native link never
 *  needs reconnecting, and a browser folder's permission needs a click in PixelDoll, so only linking is asked here. */
export function projectFolderQuestion(
	args: Record<string, unknown>,
	session: string | undefined,
	clientName?: string
): Elicit {
	let link: FolderLink | null = null;
	return {
		async form(signal) {
			if (args.action === 'reconnect' || !isDesktop()) return;
			const id = await openCharacter(args, signal);
			const found = await linkOf(id, signal);
			if (found === 'unsupported') return;
			link = found;
			const { folderForm } = await import('./appTools.ts');
			return folderForm(
				t('projectFolder.title'),
				clientName,
				`${characterName()}: ${t('projectFolder.hint')}`,
				plain(String(args.reason), 300)
			);
		},
		async accept(content, signal) {
			const [{ typedFolder, typedFolderError }, { chooseNativeFolder }] = await Promise.all([
				import('./appTools.ts'),
				import('../../desktop/projectFolder.ts')
			]);
			const typed = typedFolder(content);
			// Read before the folder window opens, as the window route does.
			const { engine } = await readExportSettings();
			const folder = await chooseNativeFolder(typed).catch((error: unknown) => {
				throw typedFolderError(error);
			});
			checkAbort(signal);
			const id = String(args.characterId);
			if (folder) {
				// Studio links the open character: never another one the user opened while the AI app asked.
				if (doc.id !== id || openingProjectId())
					throw new AgentError(
						'The open character changed. Call get_project_folder again.',
						'invalid'
					);
				await linkProjectFolder(engine, folder);
			}
			return linkedResult(id, link, false, signal, session);
		}
	};
}
