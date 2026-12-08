import { beginDesktopStudioWork, isDesktop } from '../../lib/renderer.ts';
import {
	AgentError,
	checkAbort,
	serial,
	toAgentError,
	validate,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { presentResult } from './presentResult.ts';
import { errorNext, nextSteps, withNext, type NextStep } from './next.ts';
import {
	assertToolSupported,
	inCompact,
	isCatalogTool,
	isListed,
	preferredExportDelivery,
	PROXIES,
	proxyFor,
	waitsForUser,
	type ToolProfile,
	type ToolTransport
} from './toolCatalog.ts';

export type { Json, ToolResult } from './contract.ts';

const line = serial();

/** Tools whose purpose is to reload Studio, so they never hold off that reload as unfinished agent work. */
const RELOADS_STUDIO = new Set(['install_app_update']);

/** Tools that save a file through the approved export folder or the picker. */
const SAVED_FILES = new Set([
	'export_character',
	'export_item',
	'export_move',
	'share_media',
	'export_original_generations'
]);
/** Every tool whose omitted delivery means the approved folder, else the picker. */
const DELIVERS = new Set([...SAVED_FILES, 'export_frames', 'export_direction_version']);

function extraTool(name: string): Promise<ToolHandler> | undefined {
	switch (name) {
		case 'list_pixellab_characters':
		case 'import_pixellab_character':
		case 'link_pixellab_character':
			return import('./pixelLabTools.ts').then(({ pixelLabTools }) => pixelLabTools[name]);
		case 'render_play_sequence':
			return import('./playSequence.ts').then(({ renderPlaySequence }) => renderPlaySequence);
		case 'get_project_folder':
		case 'manage_project_folder':
		case 'request_project_folder':
			return import('./folderTools.ts').then(({ folderTools }) => folderTools[name]);
		case 'get_sync_status':
		case 'connect_cloud_sync':
		case 'manage_sync':
		case 'resolve_sync_conflict':
		case 'apply_sync_revision':
		case 'manage_or_delete_cloud_copy':
		case 'list_cloud_recovery':
		case 'restore_from_cloud':
		case 'import_cloud_folder':
			return import('./cloudTools.ts').then(({ cloudTools }) => cloudTools[name]);
		case 'list_github_repositories':
		case 'connect_team_library':
		case 'publish_github':
			return import('./githubTools.ts').then(({ githubTools }) => githubTools[name]);
		case 'list_trash':
		case 'restore_character_from_trash':
		case 'restore_asset_from_trash':
		case 'trash_character':
		case 'trash_wardrobe_item':
		case 'trash_move_or_state':
		case 'trash_outfit':
		case 'delete_trash_entry':
			return import('./trashTools.ts').then(({ trashTools }) => trashTools[name]);
		case 'edit_item':
		case 'edit_slot':
		case 'match_colors':
		case 'restore_item_views':
		case 'accept_item_issues':
		case 'randomize_look':
			return import('./wardrobeTools.ts').then(({ wardrobeTools }) => wardrobeTools[name]);
		case 'connect_pixellab':
		case 'disconnect_pixellab':
			return import('./accountTools.ts').then(({ accountTools }) => accountTools[name]);
		case 'get_account_status':
		case 'estimate_costs':
		case 'get_preferences':
		case 'set_preferences':
		case 'reset_preferences_or_delete_suggestions':
		case 'open_studio':
		case 'set_view':
		case 'get_problem_report':
		case 'edit_or_delete_prompt_suggestions':
			return import('./settingsTools.ts').then(({ settingsTools }) => settingsTools[name]);
		case 'request_folder_access':
		case 'request_tab_handoff':
		case 'delete_finished_activity':
		case 'get_release_notes':
		case 'install_app_update':
			return import('./appTools.ts').then(({ appTools }) => appTools[name]);
		case 'adjust_frame':
		case 'edit_character_directions':
		case 'export_direction_version':
		case 'export_frames':
		case 'replace_frames':
		case 'restore_frames':
		case 'read_frame_pixels':
		case 'edit_frame_pixels':
		case 'edit_rig_joints':
		case 'mark_body_fit_compatible':
			return import('./frameTools.ts').then(({ frameTools }) => frameTools[name]);
		case 'list_shared_items':
		case 'preview_shared_item':
		case 'keep_shared_item':
			return import('./sharedWardrobeTools.ts').then(
				({ sharedWardrobeTools }) => sharedWardrobeTools[name]
			);
		case 'list_try_on_looks':
		case 'inspect_try_on_look':
		case 'accept_try_on_look':
			return import('./tryOnTools.ts').then(({ tryOnTools }) => tryOnTools[name]);
		case 'review_new_state':
		case 'accept_new_state':
		case 'delete_new_state':
			return import('./stateTools.ts').then(({ stateTools }) => stateTools[name]);
		case 'review_appearance_edit':
		case 'accept_or_delete_appearance_edit':
			return import('./paid/appearancePlans.ts').then(
				({ appearanceTools }) => appearanceTools[name]
			);
		case 'review_item_fix':
		case 'accept_or_delete_item_fix':
			return import('./itemFixReview.ts').then(
				({ itemFixReviewTools }) => itemFixReviewTools[name]
			);
		case 'restore_library_backup':
			return import('./backupTools.ts').then(({ restoreLibraryBackup }) => restoreLibraryBackup);
		case 'prepare_character_reference':
			return import('./referenceTools.ts').then(
				({ prepareCharacterReference }) => prepareCharacterReference
			);
		case 'inspect_local_character_zip':
			return import('./localImport.ts').then(
				({ inspectLocalCharacterZip }) => inspectLocalCharacterZip
			);
		case 'plan_import':
		case 'apply_import':
			return import('./assetImport.ts').then(({ assetImportTools }) => assetImportTools[name]);
	}
}

/** Runs a tool by name. In the Compact profile a proxy runs the tool it names once that tool's risk class matches the
 *  proxy's, and every hint for a tool Compact leaves out comes back as a ready proxy call. */
export async function callTool(
	name: string,
	args: unknown,
	signal: AbortSignal,
	session?: string,
	clientName?: string,
	transport: ToolTransport = 'desktop',
	/** Whether this connection's catalog listed folder delivery (Desktop only). */
	exportFolder = false,
	profile: ToolProfile = 'full'
): Promise<ToolResult> {
	if (PROXIES.has(name)) {
		const { tool, arguments: inner } = proxied(transport, name, args);
		return callTool(tool, inner, signal, session, clientName, transport, exportFolder, profile);
	}
	const run = () =>
		runTool(name, args, signal, session, clientName, transport, exportFolder, profile);
	if (profile !== 'compact') return run();
	try {
		const result = await run();
		return { ...result, data: throughProxies(result.data) };
	} catch (error) {
		if (error instanceof AgentError && error.next)
			error.next = error.next.map((step) => throughProxy(step));
		throw error;
	}
}

/** The tool a proxy call names, refused when it belongs to another proxy's risk class. */
function proxied(transport: ToolTransport, name: string, args: unknown) {
	assertToolSupported(transport, name, args ?? {});
	const { tool, arguments: inner = {} } = args as {
		tool: string;
		arguments?: { [key: string]: Json };
	};
	if (PROXIES.has(tool)) throw new AgentError(`Call ${tool} directly.`, 'invalid');
	// An unknown name gets the tool's own refusal, with its closest names. A known one keeps its risk class even where
	// discovery hides it, since desktop still runs it by name. An alias keeps its risk class too.
	if (!isCatalogTool(tool)) return { tool, arguments: inner };
	const proxy = proxyFor(tool);
	if (proxy !== name)
		throw new AgentError(
			`${tool} ${proxy === 'pixeldoll_read' ? 'only reads' : proxy === 'pixeldoll_delete' ? 'deletes permanently' : 'changes something'}, so it runs through ${proxy}.`,
			'invalid',
			[
				{
					tool: proxy,
					why: 'The same call through its own proxy.',
					args: { tool, arguments: inner }
				}
			]
		);
	return { tool, arguments: inner };
}

/** A hint for a tool Compact leaves out, as the proxy call that runs it. */
function throughProxy(step: NextStep): NextStep {
	if (inCompact(step.tool)) return step;
	return {
		...step,
		tool: proxyFor(step.tool),
		args: { tool: step.tool, arguments: step.args ?? {} }
	};
}

/** Every `next` list in a reply, including the ones nested in Activity entries, through `throughProxy`. */
function throughProxies(value: Json): Json {
	if (Array.isArray(value)) return value.map(throughProxies);
	if (!value || typeof value !== 'object') return value;
	return Object.fromEntries(
		Object.entries(value).map(([key, field]) => [
			key,
			key === 'next' && Array.isArray(field)
				? field.map((step) =>
						step &&
						typeof step === 'object' &&
						!Array.isArray(step) &&
						typeof step.tool === 'string'
							? (throughProxy(step as unknown as NextStep) as unknown as Json)
							: throughProxies(step)
					)
				: throughProxies(field)
		])
	);
}

type Args = Record<string, unknown>;

/** Fields of `input` that are set, so a routed call carries only what its target accepts. */
function pick(input: Args, ...fields: string[]): Args {
	return Object.fromEntries(
		fields.flatMap((field) => (input[field] === undefined ? [] : [[field, input[field]]]))
	);
}

/** The old tool that deletes each kind of result, and what it needs besides the given fields. Their schemas refuse a
 *  field that belongs to another kind. */
const DELETED_RESULTS: Record<string, [string, Args?]> = {
	draft: ['delete_draft'],
	move: ['delete_new_move'],
	state: ['delete_new_state'],
	item_fix: ['accept_or_delete_item_fix', { decision: 'delete' }],
	appearance_edit: ['accept_or_delete_appearance_edit', { decision: 'delete' }],
	failed_character: ['delete_failed_character']
};

/** The tool that does the work of `name` with `input`. A merged or split tool runs the handler of the old name it
 *  took over (still callable as an alias), so both names share one implementation, one schema check and its hints. */
export function routed(name: string, input: Args): [string, Args] {
	const without = (field: string) => {
		const { [field]: _field, ...rest } = input;
		return rest;
	};
	switch (name) {
		case 'undo':
			return [input.redo === true ? 'redo' : 'undo', without('redo')];
		case 'wear_items':
			if (input.outfitId === undefined) return [name, input];
			if (input.wear !== undefined || input.takeOff !== undefined)
				throw new AgentError('Pass outfitId alone, or wear and takeOff without it.', 'invalid');
			return ['wear_outfit', pick(input, 'characterId', 'outfitId')];
		case 'restore_from_trash':
			return input.characterId === undefined
				? ['restore_character_from_trash', pick(input, 'trashId')]
				: ['restore_asset_from_trash', input];
		case 'delete_result': {
			const [tool, extra] = DELETED_RESULTS[String(input.result)];
			return [tool, { ...without('result'), ...extra }];
		}
		case 'accept_item_fix':
			return ['accept_or_delete_item_fix', { ...input, decision: 'keep' }];
		case 'accept_appearance_edit':
			return ['accept_or_delete_appearance_edit', { ...input, decision: 'keep' }];
		case 'manage_cloud_copy':
			return ['manage_or_delete_cloud_copy', input];
		case 'delete_cloud_copy':
			return ['manage_or_delete_cloud_copy', { action: 'delete' }];
		case 'set_preferences':
			if (input.reset === undefined) {
				if (input.values === undefined)
					throw new AgentError('Pass values to change or reset to reset sections.', 'invalid');
				return [name, input];
			}
			if (input.values !== undefined)
				throw new AgentError('Pass values or reset, not both.', 'invalid');
			return ['reset_preferences_or_delete_suggestions', { sections: input.reset }];
		case 'edit_or_delete_prompt_suggestions':
			if (input.list !== undefined) return [name, input];
			if (input.action !== 'restore')
				throw new AgentError('Pass list: only restore works on every list at once.', 'invalid');
			return ['reset_preferences_or_delete_suggestions', { sections: ['promptSuggestions'] }];
	}
	return [name, input];
}

/** Activity polling runs beside the shared Studio operation queue, so it cannot delay another caller's edit. */
async function runTool(
	name: string,
	args: unknown,
	signal: AbortSignal,
	session: string | undefined,
	clientName: string | undefined,
	transport: ToolTransport,
	exportFolder: boolean,
	profile: ToolProfile
): Promise<ToolResult> {
	checkAbort(signal);
	const raw = args === undefined ? {} : args;
	const tool = assertToolSupported(transport, name, raw);
	const called = structuredClone(raw) as Record<string, unknown>;
	validate(tool.inputSchema, called);
	const [route, input] = routed(name, called);
	if (route !== name) assertToolSupported(transport, route, input);
	const quoteDetail = tool.inputSchema.properties?.quoteDetail ? input.quoteDetail : 'full';
	delete input.quoteDetail;
	const has = (tool: string) => isListed(transport, tool);
	const delivery = preferredExportDelivery(transport, exportFolder);
	// The approved folder is the verified save that needs no OS dialog, so it is what an omitted delivery means; without
	// one, the files only Desktop saves go through the picker. Decided here, so a picker call is known to wait for the user.
	const delivers =
		DELIVERS.has(name) || (name === 'render_play_sequence' && input.output === 'gif');
	if (delivers && input.delivery === undefined && transport === 'desktop') {
		if (delivery === 'folder') input.delivery = 'folder';
		else if (name !== 'export_character') input.delivery = 'picker';
	}
	const once = async (signal: AbortSignal) => {
		// Read-only tools may finish or receive a retryable error during a page reload.
		const finish =
			isDesktop() && tool.annotations.readOnlyHint !== true && !RELOADS_STUDIO.has(name)
				? beginDesktopStudioWork()
				: undefined;
		try {
			const result = await dispatchTool(
				route,
				input,
				signal,
				session,
				clientName,
				transport,
				delivery,
				profile
			);
			const next = nextSteps(route, input as Record<string, Json>, result.data, has, delivery);
			return presentResult(route, input, quoteDetail, withNext(result, next));
		} catch (error) {
			// Every refusal leaves with a way forward: its own next step, or the default for its code.
			const refusal = toAgentError(error);
			if (!refusal) throw error;
			if (!refusal.next?.length && !refusal.stopAction) {
				const { next, stopAction } = errorNext(route, input as Record<string, Json>, refusal, has);
				if (next.length) refusal.next = next;
				refusal.stopAction = stopAction;
			}
			throw refusal;
		} finally {
			finish?.();
		}
	};
	const run = async (signal: AbortSignal) => {
		try {
			return await once(signal);
		} catch (error) {
			// A decision on work this AI app started before reconnecting raises the control approval itself, instead of
			// a separate request_operation_control round trip, then decides once more under the user's answer.
			const control = error instanceof AgentError ? error.next?.[0] : undefined;
			if (
				control?.tool !== 'request_operation_control' ||
				name === 'request_operation_control' ||
				tool.annotations.readOnlyHint === true ||
				!has('request_operation_control')
			)
				throw error;
			const decide = async (signal: AbortSignal) => {
				await dispatchTool(
					'request_operation_control',
					control.args ?? {},
					signal,
					session,
					clientName,
					transport,
					delivery,
					profile
				);
				return once(signal);
			};
			// A decision call has the standard timeout, shorter than the prompt: unanswered after the grace period, it
			// returns a pending reply that get_activity follows, as an interactive call does.
			if (waitsForUser(name, input)) return decide(signal);
			const { deferInteraction } = await import('./interactions.ts');
			return deferInteraction(name, session, signal, decide);
		}
	};
	if (!waitsForUser(name, input)) return run(signal);
	const { deferInteraction } = await import('./interactions.ts');
	const elicit =
		transport !== 'desktop'
			? undefined
			: name === 'request_folder_access'
				? (await import('./appTools.ts')).folderAccessQuestion(input, clientName)
				: name === 'request_project_folder'
					? (await import('./folderTools.ts')).projectFolderQuestion(input, session, clientName)
					: undefined;
	return deferInteraction(name, session, signal, run, elicit);
}

async function dispatchTool(
	name: string,
	input: Record<string, unknown>,
	signal: AbortSignal,
	session: string | undefined,
	clientName: string | undefined,
	transport: ToolTransport,
	delivery: string | undefined,
	profile: ToolProfile
): Promise<ToolResult> {
	if (name === 'pixeldoll_overview') {
		const { overview } = await import('./overview.ts');
		return overview(signal, session, transport, delivery, input.topic as string | undefined, {
			tool: input.tool as string | undefined,
			profile
		});
	}
	if (name === 'get_activity') {
		const { getActivity } = await import('./activity.ts');
		return getActivity(input, signal, session);
	}
	if (name === 'confirm_request') {
		const { confirmRequest } = await import('./confirmRequest.ts');
		return confirmRequest(input, signal, session);
	}
	if (name === 'import_local_character') {
		const { importLocalCharacter } = await import('./localImport.ts');
		checkAbort(signal);
		return importLocalCharacter(input, signal, session, clientName);
	}
	if (name === 'publish_project_folder' || name === 'plan_project_folder_publish') {
		const { folderTools } = await import('./folderTools.ts');
		checkAbort(signal);
		return folderTools[name](input, signal, session, clientName);
	}
	if (name === 'preview_library_backup' || name === 'export_library_backup') {
		const { previewLibraryBackup, exportLibraryBackup } = await import('./backupTools.ts');
		checkAbort(signal);
		return (name === 'preview_library_backup' ? previewLibraryBackup : exportLibraryBackup)(
			input,
			signal,
			session,
			clientName
		);
	}
	if (
		SAVED_FILES.has(name) &&
		(name !== 'export_character' ||
			input.delivery === 'picker' ||
			input.delivery === 'folder' ||
			input.requestId !== undefined)
	) {
		const artifacts = await import('./artifactTools.ts');
		checkAbort(signal);
		const handler =
			name === 'export_item'
				? artifacts.exportItemToDestination
				: name === 'export_move'
					? artifacts.exportMoveToDestination
					: name === 'share_media'
						? artifacts.saveShareMedia
						: name === 'export_original_generations'
							? artifacts.exportOriginalGenerations
							: artifacts.exportCharacterToDestination;
		return handler(input, signal, session, clientName);
	}
	const resolve = async () => {
		const extra = await extraTool(name);
		if (extra) {
			checkAbort(signal);
			return extra(input, signal, session, clientName);
		}
		const { freeTools } = await import('./freeTools.ts');
		let handler: ToolHandler | undefined;
		if (Object.hasOwn(freeTools, name)) handler = freeTools[name];
		else {
			const { paidTools }: { paidTools: Record<string, ToolHandler> } =
				await import('./paid/index.ts');
			if (Object.hasOwn(paidTools, name)) handler = paidTools[name];
			else {
				const { reviewActions }: { reviewActions: Record<string, ToolHandler> } =
					await import('./reviewActions.ts');
				if (Object.hasOwn(reviewActions, name)) handler = reviewActions[name];
			}
		}
		if (!handler) throw new AgentError(`"${name}" is unavailable in this build.`, 'unsupported');
		checkAbort(signal);
		return handler(input, signal, session, clientName);
	};
	// A call that waits for the user returns pending while it waits, so holding the queue would stall every other call
	// behind the prompt. Interactions run one at a time instead (deferInteraction), and request_budget, which waits for
	// its answer in the call, allows one prompt at a time itself.
	return waitsForUser(name, input) || name === 'request_budget' ? resolve() : line(resolve, signal);
}
