import { supportsFolderPublishing } from '../../lib/project-folder/support.ts';
import { githubConfigured, syncConfigured } from '../../lib/sync/config.ts';
import { workspaceCopy } from '../../lib/store/workspace-mode.ts';
import { supportsArtifactSave } from '../../desktop/artifactSaveSupport.ts';
import catalog from './catalog.json';
import { AgentError, validate, type ToolMetadata } from './contract.ts';
import type { ToolProfile } from './profiles.ts';

export type ToolTransport = 'desktop' | 'assistant' | 'webmcp' | 'browser';

/** Desktop routing metadata, which the broker reads and strips from discovery. `list`: the profile or profiles that
 *  list a tool (default `full`; `both` is full and compact; `none` for an alias, which keeps its routing). `proxy`: a Compact proxy, which runs the tool named in its `tool`
 *  argument with that tool's timeout and client-name policy. `alwaysLoad`: loaded up front by AI apps that defer tool
 *  definitions; the shell keeps no list of its own. */
interface DesktopMetadata {
	/** A class every shell reads, or seconds (clamped), which only shells with `tool-policy-2` read. */
	timeout?: string | number;
	clientName?: boolean;
	chatConfirm?: boolean;
	/** A profile name the site defines, `both`, `none`, or an array of names. */
	list?: string | readonly string[];
	proxy?: boolean;
	alwaysLoad?: boolean;
}

type CatalogTool = ToolMetadata & { annotations: { desktop?: DesktopMetadata } };

const desktopOnly = new Set([
	'import_local_character',
	'inspect_local_character_zip',
	'plan_import',
	'apply_import',
	'share_media',
	'preview_library_backup',
	'restore_library_backup',
	'export_library_backup',
	'export_item',
	'export_move',
	'export_direction_version',
	'export_frames',
	'replace_frames',
	'import_cloud_folder',
	'export_original_generations',
	'request_folder_access',
	'confirm_request'
]);

/** Desktop has one window, which always runs the generation jobs. */
const browserOnly = new Set(['request_tab_handoff']);

/** The core loop, which both profiles list. Compact lists only these and the proxies, which reach every other tool. */
export const COMPACT_TOOLS: ReadonlySet<string> = new Set([
	'pixeldoll_overview',
	'list_characters',
	'inspect_character',
	'open_character',
	'render_frames',
	'inspect_item',
	'wear_items',
	'set_color',
	'save_outfit',
	'undo',
	'create_character',
	'create_item',
	'add_move',
	'pose_equipment',
	'get_activity',
	'accept_draft',
	'accept_new_move',
	'cancel_operation',
	'request_budget',
	'export_character',
	'confirm_request'
]);

/** Compact's proxies, one per risk class, so a host can still gate reads, changes and permanent deletes apart. */
export const PROXIES: ReadonlySet<string> = new Set([
	'pixeldoll_read',
	'pixeldoll_change',
	'pixeldoll_delete'
]);

export { TOOL_PROFILES, toolProfile, type ToolProfile } from './profiles.ts';

/** The tools an AI app lists when its owner chose none in Settings and its launch passed no `--profile`: the first entry
 *  its reported name contains (case-insensitive), else `default`. Compact where loading every tool up front fails or
 *  costs the most: VS Code caps a request at 128 tools, Windsurf at 100, and OpenCode loads direct tools up front.
 *  Desktop registers it with the catalog, so it changes with a site deploy. */
export const APP_PROFILES: {
	apps: readonly (readonly [name: string, profile: ToolProfile])[];
	default: ToolProfile;
} = {
	apps: [
		['visual studio code', 'compact'],
		['vscode', 'compact'],
		['windsurf', 'compact'],
		['opencode', 'compact']
	],
	default: 'full'
};

const LEGACY_LISTS = ['full', 'both', 'compact', 'none'];

/** The catalog an older shell (without `tool-policy-2`) can read: such a shell refuses the whole registration for a
 *  timeout in seconds or a list it does not know. Seconds become the class that waits at least as long (standard is
 *  120 s), and a list keeps only full and compact; a tool listed in neither stays callable but unlisted. */
export function forOlderShell<T extends { annotations?: { desktop?: DesktopMetadata } }>(
	tools: T[]
): T[] {
	return tools.map((tool) => {
		const desktop = tool.annotations?.desktop;
		if (!desktop) return tool;
		const { timeout, list } = desktop;
		const legacy: DesktopMetadata = { ...desktop };
		if (typeof timeout === 'number') legacy.timeout = timeout > 120 ? 'interactive' : 'standard';
		if (list !== undefined && !(typeof list === 'string' && LEGACY_LISTS.includes(list))) {
			const names = new Set<string>(typeof list === 'string' ? [list] : list);
			if (names.has('both')) names.add('full').add('compact');
			const full = names.has('full');
			const compact = names.has('compact');
			if (full && compact) legacy.list = 'both';
			else if (compact) legacy.list = 'compact';
			else if (full) delete legacy.list;
			else legacy.list = 'none';
		}
		return { ...tool, annotations: { ...tool.annotations, desktop: legacy } };
	});
}

/** Old names that still run for one release, as their own definitions and handlers, but are listed nowhere: each
 *  split a mixed risk class or merged into the tool named here. */
export const ALIASES: ReadonlyMap<string, string> = new Map([
	['delete_draft', 'delete_result'],
	['delete_new_move', 'delete_result'],
	['delete_new_state', 'delete_result'],
	['delete_failed_character', 'delete_result'],
	['accept_or_delete_item_fix', 'accept_item_fix'],
	['accept_or_delete_appearance_edit', 'accept_appearance_edit'],
	['redo', 'undo'],
	['wear_outfit', 'wear_items'],
	['restore_character_from_trash', 'restore_from_trash'],
	['restore_asset_from_trash', 'restore_from_trash'],
	['review_stopped_move', 'review_paid_attempt'],
	['manage_or_delete_cloud_copy', 'manage_cloud_copy'],
	['reset_preferences_or_delete_suggestions', 'set_preferences']
]);

/** The proxy that runs `name` in the Compact profile: its risk class decides, so no proxy mixes reads, changes and
 *  permanent deletes. */
export function proxyFor(name: string) {
	const { annotations } = everyTool.get(name) ?? {};
	return annotations?.readOnlyHint
		? 'pixeldoll_read'
		: annotations?.destructiveHint
			? 'pixeldoll_delete'
			: 'pixeldoll_change';
}

/** Whether the Compact profile lists `name` itself, so hints call it directly. */
export const inCompact = (name: string) => COMPACT_TOOLS.has(name) || PROXIES.has(name);

const sessionControls = new Set([
	'cancel_operation',
	'resolve_stopped_move',
	'review_stopped_move',
	'review_paid_attempt',
	'delete_failed_character',
	'request_operation_control',
	'request_budget',
	'publish_project_folder'
]);

const folderPublishTools = new Set([
	'publish_project_folder',
	'plan_project_folder_publish',
	'manage_project_folder'
]);
/** Tools that read a ZIP from the approved intake folder. */
const intakeTools = new Set([
	'inspect_local_character_zip',
	'plan_import',
	'apply_import',
	'replace_frames',
	'import_cloud_folder'
]);
/** Cloud Sync changes, listed only where Cloud Sync can be connected. get_sync_status says why it cannot. */
const syncTools = new Set([
	'connect_cloud_sync',
	'manage_sync',
	'resolve_sync_conflict',
	'apply_sync_revision',
	'manage_or_delete_cloud_copy',
	'manage_cloud_copy',
	'delete_cloud_copy',
	'list_cloud_recovery',
	'restore_from_cloud'
]);
/** GitHub tools, listed only where the user can sign in to GitHub. */
const githubTools = new Set(['list_github_repositories', 'connect_team_library', 'publish_github']);

const needsSession = new Set([
	...sessionControls,
	'create_character',
	'enhance_prompt',
	'create_item',
	'add_move',
	'pose_equipment',
	'setup_character_rig',
	'create_try_on_looks',
	'finish_try_on_look',
	'create_state',
	'continue_state',
	'fit_state_joints',
	'edit_appearance',
	'choose_paid_option'
]);

/** Whether a call can wait for the user (a save picker or an in-app prompt), by the same timeout class the desktop
 *  broker reads, on every transport. */
export function waitsForUser(name: string, input: Record<string, unknown>) {
	const timeout = (catalog as CatalogTool[]).find((tool) => tool.name === name)?.annotations.desktop
		?.timeout;
	return timeout === 'interactive' || (timeout === 'pickerDelivery' && input.delivery === 'picker');
}

/** Tools with fields that read a ZIP from the desktop's approved intake folder. */
const REFERENCE_TOOLS = new Set([
	'create_character',
	'enhance_prompt',
	'create_state',
	'edit_appearance',
	'add_move'
]);
const INTAKE_FIELDS = new Set(['referenceZip', 'importedMotion', 'frameZip']);

function withoutReferenceZip(tool: CatalogTool): CatalogTool {
	const properties = Object.fromEntries(
		Object.entries(tool.inputSchema.properties ?? {}).filter(([name]) => !INTAKE_FIELDS.has(name))
	);
	if (tool.name === 'enhance_prompt' && properties.context?.description) {
		properties.context = {
			...properties.context,
			description: properties.context.description
				.replace(', frameZip', '')
				.replace(', referenceZip', '')
		};
	}
	return { ...tool, inputSchema: { ...tool.inputSchema, properties } };
}

/** A paid attempt's results download through the browser where no confirmed save picker exists. */
function withoutPicker(tool: CatalogTool): CatalogTool {
	const properties = tool.inputSchema.properties ?? {};
	return {
		...tool,
		inputSchema: {
			...tool.inputSchema,
			properties: { ...properties, delivery: { ...properties.delivery, enum: ['download'] } }
		}
	};
}

/** render_play_sequence where nothing can save its GIF: frames only. */
function framesOnly(tool: CatalogTool): CatalogTool {
	const {
		delivery: _delivery,
		requestId: _requestId,
		...properties
	} = tool.inputSchema.properties ?? {};
	return {
		...tool,
		description:
			'Render a scripted top-down or side-scroller Play sequence as labeled frames. steps reports the clips, attack layering and hidden items for each row. Free and read-only.',
		annotations: { ...tool.annotations, readOnlyHint: true },
		inputSchema: {
			...tool.inputSchema,
			properties: { ...properties, output: { ...properties.output, enum: ['frames'] } }
		}
	};
}

function withoutNativeDelivery({ annotations, ...tool }: CatalogTool): CatalogTool {
	const { desktop: _desktop, ...publicAnnotations } = annotations;
	if (tool.name === 'render_play_sequence')
		return framesOnly({ ...tool, annotations: publicAnnotations });
	if (REFERENCE_TOOLS.has(tool.name))
		return withoutReferenceZip({ ...tool, annotations: publicAnnotations });
	if (tool.name === 'choose_paid_option')
		return withoutPicker({ ...tool, annotations: publicAnnotations });
	if (tool.name !== 'export_character') return { ...tool, annotations: publicAnnotations };
	const { requestId: _requestId, ...properties } = tool.inputSchema.properties ?? {};
	return {
		...tool,
		description:
			'Download a character or saved outfit ZIP with optional contents. Manage the saved file at its destination.',
		inputSchema: {
			...tool.inputSchema,
			properties: {
				...properties,
				delivery: { type: 'string', enum: ['download'] }
			}
		},
		annotations: publicAnnotations
	};
}

function index(tools: CatalogTool[]) {
	return new Map(tools.map((tool) => [tool.name, tool]));
}

function browserPaidTool(tool: CatalogTool): CatalogTool {
	const { budgetGenerations: _budget, ...properties } = tool.inputSchema.properties ?? {};
	return {
		...tool,
		description: `${tool.description} PixelDoll asks the user to approve each paid tool call.`,
		inputSchema: { ...tool.inputSchema, properties }
	};
}

const desktop = catalog as CatalogTool[];
// Only the desktop broker serves profiles, so only it lists the proxies.
const assistant = desktop
	.filter(({ name }) => !desktopOnly.has(name) && !PROXIES.has(name))
	.map(withoutNativeDelivery);
// Browser and WebMCP callers have no trusted conversation ID. WebMCP asks inside each paid call.
const browser = index(assistant.filter(({ name }) => !needsSession.has(name)));
const everyTool = index(desktop);
const catalogByTransport = {
	desktop: index(desktop.filter(({ name }) => !browserOnly.has(name))),
	assistant: index(assistant),
	webmcp: index(
		assistant
			.filter(({ name }) => !sessionControls.has(name))
			.map((tool) => (needsSession.has(tool.name) ? browserPaidTool(tool) : tool))
	),
	browser
} satisfies Record<ToolTransport, Map<string, CatalogTool>>;

function canUseIntakeFolder(nativeImport: boolean) {
	return (
		!workspaceCopy &&
		(supportsFolderPublishing() || (nativeImport && !!globalThis.navigator?.locks))
	);
}

function canDiscover(name: string, nativeImport = false) {
	if (intakeTools.has(name)) return canUseIntakeFolder(nativeImport);
	if (folderPublishTools.has(name)) return supportsFolderPublishing();
	if (syncTools.has(name)) return syncConfigured();
	if (githubTools.has(name)) return githubConfigured();
	return true;
}

// These tools save only through the approved export folder or the picker, so they need one of them.
const savedFiles = new Set([
	'share_media',
	'export_item',
	'export_move',
	'export_frames',
	'export_direction_version',
	'export_original_generations'
]);

/** A saved-file tool offering only the deliveries this connection has, and requestId only with folder replay. */
function withDeliveries(
	tool: CatalogTool,
	save: boolean,
	folder: boolean,
	replay: boolean
): CatalogTool {
	const { requestId, delivery, ...properties } = tool.inputSchema.properties ?? {};
	return {
		...tool,
		inputSchema: {
			...tool.inputSchema,
			properties: {
				...properties,
				...(folder && replay && requestId && { requestId }),
				delivery: {
					...delivery,
					enum: [...(folder ? ['folder'] : []), ...(save ? ['picker'] : [])]
				}
			}
		}
	};
}

/** The verified delivery next steps and recipes name. exportFolder is whether this call's connection was listed
 *  folder delivery, which the caller passes so no connection's catalog changes another's advice. */
export function preferredExportDelivery(transport: ToolTransport, exportFolder = false) {
	if (transport !== 'desktop') return undefined;
	return exportFolder && !workspaceCopy ? 'folder' : supportsArtifactSave() ? 'picker' : undefined;
}

/** Marks the profiles that list a tool, which the broker reads: the core in both, a proxy in Compact only, an alias in
 *  neither, the rest in Full only (the default). Marks the proxies too, which the broker routes by their target. */
function listedIn(tool: CatalogTool): CatalogTool {
	const list = COMPACT_TOOLS.has(tool.name)
		? 'both'
		: PROXIES.has(tool.name)
			? 'compact'
			: ALIASES.has(tool.name)
				? 'none'
				: undefined;
	return list
		? {
				...tool,
				annotations: {
					...tool.annotations,
					desktop: {
						...tool.annotations.desktop,
						list,
						...(PROXIES.has(tool.name) && { proxy: true })
					}
				}
			}
		: tool;
}

function desktopTools(
	folder: boolean,
	replay: boolean,
	nativeImport: boolean,
	backup: boolean,
	signIn: boolean,
	chatConfirm: boolean
) {
	const save = supportsArtifactSave();
	return desktop
		.filter(
			({ name }) =>
				!browserOnly.has(name) &&
				canDiscover(name, nativeImport) &&
				// Only a shell that takes the sign-in back from the browser can finish it.
				(signIn || name !== 'connect_cloud_sync') &&
				// Only a broker that lists it per AI app may carry it: the AI apps without chat confirmation never see it.
				(chatConfirm || name !== 'confirm_request') &&
				(save ||
					((folder || !savedFiles.has(name)) && (name !== 'export_library_backup' || backup)))
		)
		.map(listedIn)
		.map((tool) => {
			if (savedFiles.has(tool.name))
				return save && folder && replay ? tool : withDeliveries(tool, save, folder, replay);
			if (tool.name === 'render_play_sequence')
				return save && folder && replay
					? tool
					: save || folder
						? withDeliveries(tool, save, folder, replay)
						: framesOnly(tool);
			if (tool.name === 'create_character')
				return canUseIntakeFolder(nativeImport)
					? {
							...tool,
							description: `${tool.description} Use referenceZip to draw from a PNG in the approved folder.`
						}
					: withoutReferenceZip(tool);
			if (REFERENCE_TOOLS.has(tool.name))
				return canUseIntakeFolder(nativeImport) ? tool : withoutReferenceZip(tool);
			if (tool.name === 'choose_paid_option') return save ? tool : withoutPicker(tool);
			if (tool.name === 'preview_library_backup' && !canUseIntakeFolder(nativeImport))
				return {
					...tool,
					description: `${tool.description} Ask the user to select the ZIP in the picker.`,
					inputSchema: { ...tool.inputSchema, properties: {} }
				};
			if (tool.name === 'export_library_backup') {
				if (!backup)
					return {
						...tool,
						description:
							'Save a private library backup ZIP. Requires user approval in the save dialog. Manage the saved file at its destination.',
						inputSchema: { ...tool.inputSchema, properties: {} }
					};
				return save
					? tool
					: {
							...tool,
							inputSchema: { ...tool.inputSchema, required: ['delivery', 'requestId'] }
						};
			}
			if (tool.name !== 'export_character' || (save && folder && replay)) return tool;
			if (!save && !folder) return withoutNativeDelivery(tool);
			const base = save ? tool : withoutNativeDelivery(tool);
			const { requestId, ...properties } = tool.inputSchema.properties ?? {};
			return {
				...base,
				description:
					save && folder
						? tool.description
						: save
							? 'Export a character or saved outfit ZIP. Picker delivery requires user approval in the save dialog. Manage the saved file at its destination.'
							: 'Export a character or saved outfit ZIP. Omit delivery to save and verify a new ZIP in the approved export folder. Manage the saved file at its destination.',
				inputSchema: {
					...base.inputSchema,
					properties: {
						...properties,
						...(folder && replay && requestId && { requestId }),
						delivery: {
							type: 'string' as const,
							enum: ['download', ...(save ? ['picker'] : []), ...(folder ? ['folder'] : [])]
						}
					}
				}
			};
		});
}

export function listTools(
	transport: ToolTransport,
	agentExportFolder = false,
	agentExportReplay = false,
	agentImportFolder = false,
	agentBackupFolder = false,
	desktopSignIn = false,
	chatConfirm = false
) {
	return structuredClone(
		transport === 'desktop'
			? desktopTools(
					agentExportFolder && !workspaceCopy,
					agentExportReplay,
					agentImportFolder,
					agentBackupFolder && !workspaceCopy,
					desktopSignIn,
					chatConfirm
				)
			: [...catalogByTransport[transport].values()].filter(
					({ name }) => canDiscover(name) && !ALIASES.has(name)
				)
	);
}

/** Argument names a tool accepts on any transport. */
export function toolInputProperties(name: string): Set<string> {
	return new Set(Object.keys(everyTool.get(name)?.inputSchema.properties ?? {}));
}

export function assertToolSupported(transport: ToolTransport, name: string, args?: unknown) {
	const tool = catalogByTransport[transport].get(name);
	// Existing desktop clients may call this by name. The handler supplies the fallback and next step.
	if (!tool || (transport !== 'desktop' && !canDiscover(name))) {
		if (everyTool.has(name))
			throw new AgentError(`"${name}" is unavailable on this connection.`, 'unsupported');
		throw new AgentError(`No tool "${name}". Use tool discovery for the list.`, 'not_found');
	}
	if (args !== undefined) {
		validate(tool.inputSchema, args);
		if (name === 'enhance_prompt' && transport !== 'desktop') {
			const { context } = args as { context?: Record<string, unknown> };
			if (context && Object.keys(context).some((field) => INTAKE_FIELDS.has(field)))
				throw new AgentError(
					'Enhance can read a ZIP only from the approved intake folder in PixelDoll Desktop.',
					'unsupported'
				);
		}
	}
	return structuredClone(tool);
}

/** Whether `name` is a PixelDoll tool on any transport, aliases included. */
export const isCatalogTool = (name: string) => everyTool.has(name);

/** Whether this transport runs the tool, ignoring per-connection folder options; aliases included. */
export function isAvailable(transport: ToolTransport, name: string) {
	return catalogByTransport[transport].has(name) && canDiscover(name);
}

/** Whether discovery on this transport lists the tool, ignoring per-connection folder options. */
export function isListed(transport: ToolTransport, name: string) {
	return isAvailable(transport, name) && !ALIASES.has(name);
}

function missingReason(transport: ToolTransport, name: string) {
	if (desktopOnly.has(name) && transport !== 'desktop') return 'Needs PixelDoll Desktop.';
	if (name === 'confirm_request')
		return 'Listed only for AI apps the user lets confirm requests in chat (Settings > AI apps).';
	if (browserOnly.has(name) && transport === 'desktop')
		return 'Desktop has one window, which always runs the jobs.';
	if (transport === 'webmcp' && sessionControls.has(name))
		return 'Not offered here. PixelDoll asks the user to approve each paid call instead.';
	if (transport === 'browser' && needsSession.has(name))
		return 'Paid work needs a connected AI app (PixelDoll Desktop or WebMCP).';
	if (folderPublishTools.has(name)) return 'This browser cannot write to a project folder.';
	if (syncTools.has(name)) return 'Cloud Sync cannot be connected in this app.';
	if (githubTools.has(name)) return 'GitHub sign-in is not available in this app.';
	return 'Off in the current PixelDoll settings or this browser.';
}

/** Catalog tools this transport does not list, grouped by why. */
export function unavailableTools(transport: ToolTransport) {
	const listed = new Set(listTools(transport).map(({ name }) => name));
	const groups = new Map<string, string[]>();
	for (const { name } of desktop) {
		if (listed.has(name) || PROXIES.has(name) || ALIASES.has(name)) continue;
		const why = missingReason(transport, name);
		groups.set(why, [...(groups.get(why) ?? []), name]);
	}
	return [...groups].map(([why, tools]) => ({ why, tools }));
}
