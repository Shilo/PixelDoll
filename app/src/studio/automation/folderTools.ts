// An agent's inspection, preview and publish of the project folder the user linked for the open character. The agent never
// picks a folder, asks for access, approves a replacement or keeps a file: those stay with the user in Settings.
import {
	AgentError,
	checkAbort,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { ready } from './activity.ts';
import { doc, openingProjectId, store } from '../state.svelte.ts';
import {
	checkFolderSupport,
	folderPath,
	loadFolderLink,
	previewFolderPublish,
	projectFolder,
	publishObserved,
	runtimePath,
	type FolderPublishBinding,
	type PublishObservation
} from '../projectFolder.svelte.ts';
import { isBrowserToolSession } from '../../lib/renderer.ts';
import type { FolderLink } from '../../lib/project-folder/links.ts';
import type { Plan, PlanAction, PlanKind } from '../../lib/project-folder/plan.ts';

const WHERE = 'Settings, Export, Project folder';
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
	const { characterId, linkedAt, destinationId, handle, subfolder, engine, auto, publishedAt } =
		binding.link;
	plans.set(id, {
		...binding,
		link: { characterId, linkedAt, destinationId, handle, subfolder, engine, auto, publishedAt },
		session,
		expiresAt: now + PLAN_TTL_MS
	});
	return id;
}

/** Text from the user's disk (a folder or file name) is data: cut to length and stripped of control characters. */
const plain = (text: string, max: number) =>
	[...text.replace(/\p{Cc}/gu, '?')].slice(0, max).join('');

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

const REVIEW = `The user decides in ${WHERE}; PixelDoll never replaces these files for an agent.`;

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
				next: `The browser needs the user to allow the folder again: ask them to click Reconnect in ${WHERE}.`
			};
		case 'missing':
			return {
				state: 'missing',
				next: `The linked folder is gone. The user can pick it again in ${WHERE}.`
			};
		case 'outdated':
			return {
				state: 'outdated',
				next: 'Another PixelDoll tab is newer. The user must reload this one.'
			};
		case 'unavailable':
			return {
				state: 'unavailable',
				next: 'The character is not saved or its artwork cannot be read yet. Check the Studio.'
			};
		case 'failed':
			return { state: 'failed', reason: end.reason };
		case 'taken':
		case 'overlap':
			return { state: end.kind, next: `The user can choose another folder in ${WHERE}.` };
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
	if (doc.error || !store.project) throw new AgentError('No character is open.', 'not_ready');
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

const shown = (link: FolderLink) => ({
	linkedAt: link.linkedAt,
	folder: plain(link.handle.name, 200),
	path: plain(folderPath(link), 400),
	runtime: (() => {
		const path = runtimePath(link);
		return path ? plain(path, 400) : null;
	})(),
	engine: link.engine,
	auto: link.auto,
	publishedAt: link.publishedAt ?? null
});

const folderUnavailable =
	'Use Export in Studio for a ZIP, or use Project folder in a supported browser with your character loaded there.';

async function access(link: FolderLink) {
	try {
		return await link.handle.queryPermission({ mode: 'readwrite' });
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
					next: `The user links a game folder in ${WHERE}; an agent cannot.`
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
						next: `The user links a game folder in ${WHERE}; an agent cannot.`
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
	}
};
