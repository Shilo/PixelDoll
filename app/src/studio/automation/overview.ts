// pixeldoll_overview: the entry point on every transport. It returns the full guide everywhere, because many AI apps ignore
// or truncate MCP server instructions, which carry only what must hold before the first call (instructions.md).
import guide from './guide.md?raw';
import { app } from '../../lib/app.svelte.ts';
import { queue } from '../../lib/pixellab/queue.ts';
import { accountTier } from '../../lib/pixellab/plans.ts';
import { EXPORT_ENGINES } from '../../lib/store/manifest.ts';
import { doc, store, view } from '../state.svelte.ts';
import { ready, workSummary } from './activity.ts';
import { answersFor } from './callContext.ts';
import { AgentError, isEditableCharacter, type Json, type ToolResult } from './contract.ts';
import { conciseWardrobe } from './freeTools.ts';
import { DIRECTION_WORDS, NEW_CHARACTER, type NextStep } from './next.ts';
import { studioOnlyFor } from './studioOnly.ts';
import {
	assertToolSupported,
	inCompact,
	isListed,
	listTools,
	proxyFor,
	unavailableTools,
	type ToolProfile,
	type ToolTransport
} from './toolCatalog.ts';

export const GUIDE = guide.trim();
const OVERVIEW_CHARACTERS = 10;
const OVERVIEW_ITEMS = 10;

export const TIPS: [tool: string, tip: string][] = [
	[
		'create_try_on_looks',
		'For looks to compare, use create_try_on_looks, then finish_try_on_look for the chosen preview. accept_try_on_look keeps finished looks (candidateIds for several) or one drawn in the original pose (directionFit). wear_items cannot wear a Try On look; inspect_try_on_look shows it.'
	],
	[
		'setup_character_rig',
		'setup_character_rig rigs an existing character that has no measured rig yet.'
	],
	[
		'prepare_character_reference',
		'prepare_character_reference opens a Studio draft where the user picks a reference image for create_character.'
	],
	[
		'capture_state',
		'capture_state copies an existing frame into a new State locally. It draws nothing new; use create_state for a new expression or pose.'
	],
	[
		'create_state',
		'create_state draws a new pose or expression as a State (paid), then review_new_state and accept_new_state.'
	],
	[
		'request_operation_control',
		'After a reconnect, work an earlier connection started that stopped or waits in review belongs to it. If this AI app started it, request_operation_control with its activityId: this asks the user in PixelDoll, spends nothing, and lets this connection decide it.'
	],
	[
		'fit_state_joints',
		'Joint fitting included in create_state starts after accept_new_state while the original approval covers it. fit_state_joints also prices a saved State explicitly.'
	]
];

export function recipes(has: (tool: string) => boolean, delivery?: string) {
	const start = '-> get_activity';
	return {
		create: `create_character (body four-legged for a quadruped) ${start} -> open_character`,
		...(has('request_budget') && {
			budget: `${has('estimate_costs') ? 'estimate_costs prices a whole plan, with characterId for a saved character. ' : ''}Starts price themselves and ask if the budget falls short. For several parts, request_budget once for the plan or add budgetGenerations to the first start, never a dry run per part; dryRun is for comparing options. A new budget adds to what is left`
		}),
		dress: `create_item ${start}: draws Standing first. Held slots use the gripping hand. If review, inspect_item then accept_draft; if saved, it is already kept. Use wear_items if its slot was occupied. poseOn fits selected Moves after keep; use pose_equipment for remaining gaps. Several pieces: one budget first (the budget recipe). How an item fills frames it has no art for: set_item_follow.${has('list_shared_items') ? ' Reuse PixelLab art for free: list_shared_items source objects or gallery -> keep_shared_item with source, candidateId, name and slot.' : ''}`,
		animate: `inspect_character section actionPresets lists built-in choices for add_move preset. add_move ${start} -> render_frames review true -> accept_new_move. itemIds includes fitting after keep; makeRoom applies Studio’s free frame adjustment first (alone: make_frame_room). pose_equipment without IDs fits worn items across saved Moves.`,
		fix: `render_frames the move to find the direction -> pose_equipment itemId, moveId, fix repair (keeps the design) or redraw (a new attempt) and directions ${start}. Outcome saved: render_frames. Outcome review: review_item_fix -> accept_item_fix or delete_result with its candidateId. Only whole item layers, never single pixels or the body${has('edit_frame_pixels') ? ' (those are free: the pixels recipe)' : ''}. Never use add_move redraw or create_item to fix one item, except one pose_equipment cannot pose: create_item replaces and referenceItem its id makes it again in its place`,
		review:
			'inspect_item for an item or draft; render_frames for an outfit on a move; inspect_character images true for every direction. Review only when imageDelivery.status is delivered (if partial, fetch nextImageIndex first); if omitted, ask the user to look in Studio before accepting',
		...(has('create_state') && {
			state: `create_state ${start} -> review_new_state -> accept_new_state. The quote includes joint fitting after keep unless fitJoints is false. continue_state prices unsent views if stopped.`
		}),
		...(has('edit_appearance') && {
			appearance: `edit_appearance (choice underwear for a paper-doll base, or custom with prompt; itemId for an item) ${start} until outcome review -> review_appearance_edit -> accept_appearance_edit candidateId (acceptPartial true when complete is false): a new character, or item to wear with wear_items`
		}),
		...(has('review_paid_attempt') && {
			recover: `Stopped paid work: review_paid_attempt -> choose_paid_option (a stopped Move: resolve_stopped_move). Free options run directly; paid options start ${start}. Only when the user asks to stop work: cancel_operation, or cancel_draft for an item draft.${has('resume_queue') ? ' Paused queue: resume_queue.' : ''}${has('request_tab_handoff') ? ' Generation runs in another browser tab: request_tab_handoff.' : ''}${has('get_problem_report') ? ' A failed request or Studio problem: get_problem_report, which only the user files.' : ''}`
		}),
		...(has('set_color') && {
			recolor:
				'inspect_character section colors (owner is the item or body each material colors; section items lists their materials) -> set_color material and variant (a variant, swatch, #rrggbb or tint:; for a shade like dark red, a #rrggbb darker than its color) -> render_frames to show it -> save_outfit to keep the look'
		}),
		...(has('delete_trash_entry') && {
			trash:
				'trash_wardrobe_item (itemIds and tryOn looks from list_try_on_looks in one entry), trash_move_or_state, trash_outfit or trash_character -> list_trash -> restore_from_trash. Only when the user asks to free Trash or delete for good: delete_trash_entry. With Cloud Sync, trashing also leaves the other devices of the user; a team library needs approval in PixelDoll. delete_trash_entry always asks. Only when the user asks to clear finished Activity: delete_finished_activity'
		}),
		...(has('edit_item') && {
			organize:
				'inspect_character section items (hides, untucks, keepInHand, hiddenBy, favorite) and section categories -> edit_item (hides, untuck, keepInHand, slot, favorite), edit_slot (add, edit, show, hide, move, trash), randomize_look or edit_identity outfitId -> render_frames. Free fixes before paid ones: match_colors, restore_item_views, accept_item_issues. Layers crossing in a clip: adjust_item_layer_order; one or two hands: set_item_handedness; mount seat: set_mount_seat. undo (redo true) steps through Studio history'
		}),
		...(has('set_preferences') && {
			settings: `get_account_status for the plan, balance and granted access. get_preferences -> set_preferences only for what the user asks (creation and export defaults, wardrobe, mount, theme, language, panel, audio, tips); set_preferences reset restores defaults; edit_or_delete_prompt_suggestions.${has('connect_pixellab') ? ' PixelLab: connect_pixellab asks the user to connect or replace the key in PixelDoll (you never see it); disconnect_pixellab forgets it after their approval.' : ''} AI app access: open_studio, then tell the user. Updates: get_release_notes -> install_app_update`
		}),
		...(has('get_sync_status') && {
			sync: `get_sync_status (characterId adds its earlier versions)${has('manage_sync') ? ' -> manage_sync sync. Conflicts: resolve_sync_conflict keep this, other or both; earlier version: apply_sync_revision. Deleted in the cloud: list_cloud_recovery -> restore_from_cloud. manage_cloud_copy disconnect or rebuild; delete_cloud_copy. Conflict choices and these need approval in PixelDoll' : ''}${has('import_cloud_folder') ? '. Downloaded cloud folder ZIPs: import_cloud_folder' : ''}${has('connect_cloud_sync') ? '. Connecting: connect_cloud_sync (the user approves, then signs in in their browser) -> get_activity' : '. Connecting: open_studio cloud'}`
		}),
		...(has('list_github_repositories') && {
			github:
				'list_github_repositories (repository adds branches) -> publish_github characterId, engine, repository: the user approves each commit; or connect_team_library repository, folder. Signing in to GitHub: open_studio cloud'
		}),
		...(has('manage_project_folder') && {
			folder:
				'get_project_folder -> plan_project_folder_publish -> publish_project_folder planId. manage_project_folder linkedAt: auto_on or auto_off, keep_conflicts or replace_conflicts, adopt_matching or leave_matching, release_kept, unlink (replace and unlink need the user to approve). Linking or Reconnect: request_project_folder'
		}),
		...(has('set_play_role') && {
			play: 'set_play_role characterId (alone reads the choices): choose a role with clipId, ridingPose, mount with a characterId from list_characters (or none to ride nothing), mountFly for the clip that mount flies with, or attackWith mount to let the mount attack. A ridden character moves with its own idle, walk, run, jump and attack roles and flies with its fly role, as it does on foot. See it with render_frames playRole or mounted true. Use render_play_sequence mode, mounted and steps (idle, walk east, jump, attack; flying true flies, on foot too) to inspect rider and mount clips. set_preferences mount.flying flies the mount in Preview; set_view shows a move, facing or Play mode in Studio.'
		}),
		...(has('pose_equipment') && {
			stow: `A held item put away on the back (Studio: Stow, R; its art is the Sheathed look). inspect_item stowedLook -> pose_equipment itemId, stowed true ${start} until saved -> render_frames stowed true. Without a look the item hides while stowed; edit_item keepInHand true leaves it in the hand instead (free). A wrong view: edit_frame_pixels layer stow on the Standing frame (free), or fix redraw (paid). edit_item stowedLook remove takes it off. set_view stowed shows the user. Exports carry it; games call setStowed`
		}),
		...(has('edit_frame_pixels') && {
			pixels:
				'Free fixes before a paid redraw. read_frame_pixels (item or body, clipId, direction, frame) -> edit_frame_pixels with its revision (pixels in palette colors, or shift) or edit_rig_joints -> render_frames. Larger edits: export_frames -> edit the PNG -> replace_frames dryRun -> again with its revision; restore_frames undoes hand edits; restore_frames extraParts removes body parts the moves of items drew past their design. Frame size: adjust_frame; directions and mirrors: edit_character_directions (dryRun first)'
		}),
		...(has('plan_import') && {
			import:
				'Character ZIP or ZIP of standing images (artwork with name, optional body and view): inspect_local_character_zip -> import_local_character archiveSha256 (directions and mirrored choose views). Open character: plan_import kind items or moves -> apply_import importable ids (free). Use artwork for a ZIP of item or clip images. A motion row redraws with add_move importedMotion (paid). PixelLab: import_pixellab_character dryRun lists States -> again with standingStateId, moveStateIds, poseStateIds, directions, mirrored; list_pixellab_characters pages the account; link_pixellab_character links a saved character to its PixelLab original'
		}),
		...(has('export_library_backup') && {
			backup:
				'export_library_backup (archive N saves archived data pack N); preview_library_backup -> restore_library_backup planId (keepArchived keeps archived data)'
		}),
		capture: `render_frames characterId, optional clipId (a Move or State; omit for the standing pose, or the first move when there is none) and directions. Free and read-only, also for the demo. ${DIRECTION_WORDS}`,
		export: `export_character characterId, engine (${EXPORT_ENGINES.join(', ')})${delivery === 'folder' ? '. Omit delivery to save to the approved folder; use picker only when the user asks to choose a location' : `${delivery ? ` and delivery ${delivery}` : ''}. Use delivery folder when listed, or picker`}; download is the last resort. Only delivery verified is complete; for started, tell the user to check their downloads. options playOnce, actionLayers and rpgMakerWalk match Studio's Export choices. export_item, export_move and share_media (clipId all, direction all for sheets) save the same way${has('request_folder_access') ? '. No folder yet: request_folder_access' : ''}${has('export_original_generations') ? '. Raw PixelLab results: export_original_generations' : ''}`
	};
}

const RECIPE_INDEX: Record<keyof ReturnType<typeof recipes>, string> = {
	create: 'Make a character and set up its rig.',
	budget: 'Price work and request spending approval.',
	dress: 'Make, wear and pose equipment.',
	animate: 'Add a Move and fit the worn outfit.',
	fix: 'Repair equipment frames on a Move.',
	review: 'Inspect delivered art before deciding.',
	state: 'Draw a State and measure its joints.',
	appearance: 'Redraw a character or item.',
	recover: 'Review or recover stopped paid work.',
	recolor: 'Change colors on a character or item.',
	trash: 'Move assets to Trash or recover them.',
	organize: 'Organize the library and wardrobe.',
	settings: 'Read or change preferences and account access.',
	sync: 'Connect Cloud Sync and recover revisions.',
	github: 'Connect a team library and publish to GitHub.',
	folder: 'Connect and publish to a project folder.',
	play: 'Choose roles and preview gameplay.',
	stow: 'Draw and show held items put away on the back.',
	pixels: 'Edit pixels, joints, frames and directions.',
	import: 'Bring in characters, items, Moves or States.',
	backup: 'Export, preview or restore library backups.',
	capture: 'Render saved character frames.',
	export: 'Deliver spritesheets and other artifacts.'
};

/** One tool's arguments, and in the Compact profile the proxy that runs a tool it leaves out. */
function describe(transport: ToolTransport, name: string, profile: ToolProfile): ToolResult {
	const { description, inputSchema } = assertToolSupported(transport, name);
	const call = profile === 'compact' && !inCompact(name) ? proxyFor(name) : name;
	return {
		data: {
			tool: name,
			...(call !== name && { call }),
			description,
			arguments: inputSchema as unknown as Json
		}
	};
}

/** The tools Compact leaves out, by the proxy that runs each, so the agent can find any of them by name. */
function unlistedByProxy(transport: ToolTransport) {
	const groups: Record<string, string[]> = {};
	for (const { name } of listTools(transport)) {
		// Old names a merged tool took over stay callable but unlisted, so the overview never offers them.
		if (inCompact(name) || !isListed(transport, name)) continue;
		(groups[proxyFor(name)] ??= []).push(name);
	}
	return groups;
}

export async function overview(
	signal: AbortSignal,
	session: string | undefined,
	transport: ToolTransport,
	delivery?: string,
	topic?: string,
	{ tool, profile = 'full' }: { tool?: string; profile?: ToolProfile } = {}
): Promise<ToolResult> {
	if (tool !== undefined) return describe(transport, tool, profile);
	await ready(signal);
	const has = (tool: string) => isListed(transport, tool);
	const available = recipes(has, delivery);
	const topics = [...Object.keys(available), 'guide', 'tips', 'unavailable', 'studioOnly'];
	if (topic === 'unavailable') return { data: { unavailableTools: unavailableTools(transport) } };
	if (topic === 'guide') return { data: { guide: GUIDE } };
	if (topic === 'studioOnly') return { data: { studioOnly: studioOnlyFor() } };
	if (topic === 'tips')
		return { data: { tips: TIPS.filter(([tool]) => has(tool)).map(([, tip]) => tip) } };
	if (topic !== undefined) {
		const recipe = Object.hasOwn(available, topic)
			? available[topic as keyof typeof available]
			: undefined;
		if (recipe !== undefined) return { data: { topic, recipe } };
		throw new AgentError(`Choose a topic: ${topics.join(', ')}.`, 'invalid');
	}
	const connected = !!app.key && !app.keyRejected;
	const manifest = doc.id ? view.project?.manifest : undefined;
	// The open character's ids, so the first write needs no inspect_character call.
	const open = doc.id
		? {
				id: doc.id,
				name: manifest?.name ?? '',
				editable: isEditableCharacter(doc.id),
				...(manifest && {
					moves: manifest.rig.animations.map(({ id }) => id),
					...conciseWardrobe(manifest, OVERVIEW_ITEMS)
				})
			}
		: null;
	const characters = store.projects.slice(0, OVERVIEW_CHARACTERS).map(({ id, name }) => ({
		id,
		name,
		editable: isEditableCharacter(id)
	}));
	const more = store.projects.length > OVERVIEW_CHARACTERS;
	const next: NextStep[] = more
		? [{ tool: 'list_characters', why: 'Page the rest of the characters.' }]
		: open?.editable
			? []
			: open
				? [
						{
							tool: 'copy_demo_character',
							why: 'Only to edit: the open character is read-only, so copy it for an editable one.'
						},
						NEW_CHARACTER
					]
				: [NEW_CHARACTER];
	// Work in progress is a convenience here: a damaged receipt store must not hide the status, so it points to Activity.
	const work: Record<string, Json> = await workSummary(session).catch((error: unknown) => {
		console.warn('PixelDoll could not summarize work in progress for the overview.', error);
		return { unavailable: 'Call get_activity to see work in progress.' };
	});
	return {
		data: {
			app: 'PixelDoll',
			version: __APP_VERSION__,
			transport,
			guide: GUIDE,
			connection: {
				connected,
				tier: accountTier(app.balance),
				// What the account has left, so paid work needs no get_account_status call first.
				...(connected &&
					app.balance?.subscription && {
						generationsLeft: app.balance.subscription.generations
					}),
				...(connected && app.balance?.credits?.usd && { creditsUsd: app.balance.credits.usd }),
				...(connected
					? {}
					: {
							note: has('connect_pixellab')
								? 'Paid work needs PixelLab: connect_pixellab asks the user to connect it in PixelDoll.'
								: 'Paid work needs the user to connect PixelLab in PixelDoll first.'
						})
			},
			// Where the user answers this connection's approvals and folder questions, so the agent can tell them.
			answers: await answersFor(signal),
			openCharacter: open,
			characters,
			...(more && { characterCount: store.projects.length }),
			...(Object.keys(work).length && { work }),
			budget: await (await import('./paid/index.ts')).paidBudget(session),
			tabRole: queue.role,
			recipes: Object.fromEntries(
				Object.keys(available).map((key) => [key, RECIPE_INDEX[key as keyof typeof RECIPE_INDEX]])
			),
			// Compact lists only the core loop: every other tool runs through the proxy named here.
			...(profile === 'compact' && { unlisted: unlistedByProxy(transport) }),
			...(next.some((step) => has(step.tool)) && {
				next: next.filter((step) => has(step.tool)) as unknown as ToolResult['data']
			})
		}
	};
}
