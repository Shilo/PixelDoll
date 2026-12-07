import { beginDesktopStudioWork, isDesktop } from '../../lib/renderer.ts';
import type { CharacterZipOptions } from '../download.svelte.ts';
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
import { errorNext, nextSteps, withNext } from './next.ts';
import {
	assertToolSupported,
	isListed,
	preferredExportDelivery,
	waitsForUser,
	type ToolTransport
} from './toolCatalog.ts';

export type { Json, ToolResult } from './contract.ts';

const line = serial();

function extraTool(name: string): Promise<ToolHandler> | undefined {
	switch (name) {
		case 'list_pixellab_characters':
		case 'import_pixellab_character':
		case 'link_pixellab_character':
			return import('./pixelLabTools.ts').then(({ pixelLabTools }) => pixelLabTools[name]);
		case 'get_project_folder':
		case 'manage_project_folder':
			return import('./folderTools.ts').then(({ folderTools }) => folderTools[name]);
		case 'get_sync_status':
		case 'manage_sync':
		case 'resolve_sync_conflict':
		case 'apply_sync_revision':
			return import('./cloudTools.ts').then(({ cloudTools }) => cloudTools[name]);
		case 'list_trash':
		case 'restore_character_from_trash':
		case 'restore_asset_from_trash':
		case 'trash_character':
		case 'trash_wardrobe_item':
		case 'trash_clip':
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
		case 'get_account_status':
		case 'estimate_costs':
		case 'get_preferences':
		case 'set_preferences':
		case 'reset_preferences':
		case 'open_studio':
		case 'set_view':
		case 'get_problem_report':
			return import('./settingsTools.ts').then(({ settingsTools }) => settingsTools[name]);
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
		case 'list_try_on_candidates':
		case 'inspect_try_on_candidate':
		case 'accept_try_on_candidate':
			return import('./tryOnTools.ts').then(({ tryOnTools }) => tryOnTools[name]);
		case 'review_state':
		case 'accept_state':
		case 'discard_state':
			return import('./stateTools.ts').then(({ stateTools }) => stateTools[name]);
		case 'review_appearance':
		case 'decide_appearance':
			return import('./paid/appearancePlans.ts').then(
				({ appearanceTools }) => appearanceTools[name]
			);
		case 'review_item_fix':
		case 'decide_item_fix':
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
	}
}

/** Activity polling runs beside the shared Studio operation queue, so it cannot delay another caller's edit. */
export async function callTool(
	name: string,
	args: unknown,
	signal: AbortSignal,
	session?: string,
	clientName?: string,
	transport: ToolTransport = 'desktop',
	/** Whether this connection's catalog listed folder delivery (Desktop only). */
	exportFolder = false
): Promise<ToolResult> {
	checkAbort(signal);
	const raw = args === undefined ? {} : args;
	const tool = assertToolSupported(transport, name, raw);
	const input = structuredClone(raw) as Record<string, unknown>;
	validate(tool.inputSchema, input);
	const has = (tool: string) => isListed(transport, tool);
	const run = async (signal: AbortSignal) => {
		// Read-only tools may finish or receive a retryable error during a page reload.
		const finish =
			isDesktop() && tool.annotations.readOnlyHint !== true ? beginDesktopStudioWork() : undefined;
		try {
			const delivery = preferredExportDelivery(transport, exportFolder);
			const result = await dispatchTool(
				name,
				input,
				signal,
				session,
				clientName,
				transport,
				delivery
			);
			return withNext(
				result,
				nextSteps(name, input as Record<string, Json>, result.data, has, delivery)
			);
		} catch (error) {
			// Every refusal leaves with a way forward: its own next step, or the default for its code.
			const refusal = toAgentError(error);
			if (!refusal) throw error;
			if (!refusal.next?.length && !refusal.stopAction) {
				const { next, stopAction } = errorNext(name, input as Record<string, Json>, refusal, has);
				if (next.length) refusal.next = next;
				refusal.stopAction = stopAction;
			}
			throw refusal;
		} finally {
			finish?.();
		}
	};
	if (!waitsForUser(name, input)) return run(signal);
	const { deferInteraction } = await import('./interactions.ts');
	return deferInteraction(name, session, signal, run);
}

async function dispatchTool(
	name: string,
	input: Record<string, unknown>,
	signal: AbortSignal,
	session: string | undefined,
	clientName: string | undefined,
	transport: ToolTransport,
	delivery: string | undefined
): Promise<ToolResult> {
	if (name === 'pixeldoll_overview') {
		const { overview } = await import('./overview.ts');
		return overview(signal, session, transport, delivery);
	}
	if (name === 'export_character') {
		const options = input.options as CharacterZipOptions | undefined;
		const engine = input.engine ?? 'generic';
		if (options?.directionStrips && engine !== 'generic')
			throw new AgentError('Direction strips require the generic PNG + JSON format.');
		if (engine === 'rpg-maker' || engine === 'rpg-maker-xp') {
			if (options?.dressedCharacterSheets)
				throw new AgentError('RPG Maker packages do not include dressed outfit sheets.');
			if (options?.mirroredFrames !== undefined)
				throw new AgentError('RPG Maker uses its own facing layout. Omit mirroredFrames.');
		}
	}
	// The approved folder is the verified save that needs no OS dialog, so it is what an omitted delivery means.
	if (name === 'export_character' && input.delivery === undefined && delivery === 'folder')
		input.delivery = 'folder';
	if (name === 'get_activity') {
		const { getActivity } = await import('./activity.ts');
		return getActivity(input, signal, session);
	}
	if (name === 'import_local_character' || name === 'import_assets_from_zip') {
		const { importLocalCharacter, importToReview } = await import('./localImport.ts');
		checkAbort(signal);
		return (name === 'import_local_character' ? importLocalCharacter : importToReview)(
			input,
			signal,
			session,
			clientName
		);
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
		name === 'share_media' ||
		(name === 'export_character' &&
			(input.delivery === 'picker' || input.delivery === 'folder' || input.requestId !== undefined))
	) {
		const { exportCharacterToDestination, saveShareMedia } = await import('./artifactTools.ts');
		checkAbort(signal);
		return (name === 'share_media' ? saveShareMedia : exportCharacterToDestination)(
			input,
			signal,
			session,
			clientName
		);
	}
	if (name === 'export_item' || name === 'export_move') {
		const { exportItemToPicker, exportMoveToPicker } = await import('./artifactTools.ts');
		checkAbort(signal);
		return (name === 'export_item' ? exportItemToPicker : exportMoveToPicker)(
			input,
			signal,
			session,
			clientName
		);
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
	// behind the prompt. Interactions run one at a time instead (deferInteraction).
	return waitsForUser(name, input) ? resolve() : line(resolve, signal);
}
