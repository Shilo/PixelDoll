// pixeldoll_overview: the entry point on every transport. The guide is the same text Desktop sends as MCP server
// instructions (desktop/mcp/src/server.rs reads instructions.md at build time).
import instructions from './instructions.md?raw';
import { app } from '../../lib/app.svelte.ts';
import { queue } from '../../lib/pixellab/queue.ts';
import { accountTier } from '../../lib/pixellab/plans.ts';
import { EXPORT_ENGINES } from '../../lib/store/manifest.ts';
import { doc, store, view } from '../state.svelte.ts';
import { ready } from './activity.ts';
import { answersFor } from './callContext.ts';
import { AgentError, isEditableCharacter, type ToolResult } from './contract.ts';
import { DIRECTION_WORDS, NEW_CHARACTER, type NextStep } from './next.ts';
import { studioOnlyFor } from './studioOnly.ts';
import { isListed, unavailableTools, type ToolTransport } from './toolCatalog.ts';

export const GUIDE = instructions.trim();

const TIPS: [tool: string, tip: string][] = [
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
		'After accept_new_state, fit_state_joints measures the State’s joints (paid), as Studio does on save, so worn items that follow a joint and have no frames for it show on it.'
	]
];

export function recipes(has: (tool: string) => boolean, delivery?: string) {
	const start = `dryRun true${has('request_budget') ? ' -> request_budget' : ''} -> same call with expectedQuote and the dry run's requestId -> get_activity`;
	return {
		create: `create_character ${start} -> open_character${has('setup_character_rig') ? ` -> setup_character_rig ${start}, before any held item (weapon, shield, bow) or posing items on moves` : ''}`,
		...(has('request_budget') && {
			budget: `${has('estimate_costs') ? 'Before any character exists, estimate_costs prices the whole plan. ' : ''}Price each part you plan with its free dry run, then you may request_budget once for their sum, within what the user allows. A dry run the approved budget covers starts without another request; a new request adds to what is left`
		}),
		dress: `open_character -> inspect_character section categories (slots) -> create_item ${start} until it settles, once per piece the user named. A held item needs a set-up rig (inspect_character rigSetup.hasMeasuredRig). Outcome saved: it passed checks and is saved, and worn if its slot was empty (inspect_item itemId shows worn; otherwise wear_items). Only outcome review: inspect_item draftId -> accept_draft candidateId. Then pose_equipment for each other move (paid, same steps) -> export`,
		animate: `add_move (action is a template: idle, walk, run, slash for a melee swing, hurt, death or cast; for anything else, such as shooting a bow, omit action and describe it in prompt; describe body motion only, never worn or held items, or they are painted into the body) ${start} (itemIds adds the price of fitting those items after review, for one budget) -> render_frames review true -> accept_new_move candidateId -> pose_equipment itemIds equipmentToPose, all in one start (paid, same steps) -> export. A move or pose started while another runs queues behind it (outcome queued, queuePosition) and starts by itself`,
		fix: `render_frames the move to find the direction -> pose_equipment itemId, moveId, fix repair (keeps the design) or redraw (a new attempt) and directions ${start}. Outcome saved: render_frames. Outcome review: review_item_fix -> accept_or_delete_item_fix keep or delete with its candidateId. Only whole item layers, never single pixels or the body${has('edit_frame_pixels') ? ' (those are free: the pixels recipe)' : ''}. Never use add_move redraw or create_item to fix one item, except one pose_equipment cannot pose: create_item replaces and referenceItem its id makes it again in its place`,
		review:
			'inspect_item for an item or draft; render_frames for an outfit on a move; inspect_character images true for every direction. Review only when imageDelivery.status is delivered (if partial, fetch nextImageIndex first); if omitted, ask the user to look in Studio before accepting',
		...(has('create_state') && {
			state: `create_state ${start} until outcome review (outcome stopped with stoppedState: continue_state ${start} buys the remainingViews, or accept_new_state withoutViews true) -> review_new_state -> accept_new_state candidateId -> if jointFitNeeded, fit_state_joints ${start} (skip it and items without frames for the State stay hidden on it; an item whose follow mode is off needs pose_equipment) -> render_frames clipId stateId`
		}),
		...(has('edit_appearance') && {
			appearance: `edit_appearance (choice underwear for a paper-doll base, or custom with prompt; itemId for an item) ${start} until outcome review -> review_appearance_edit -> accept_or_delete_appearance_edit keep candidateId (acceptPartial true when complete is false): a new character, or item to wear with wear_items`
		}),
		...(has('review_paid_attempt') && {
			recover: `outcome failed or stopped -> review_paid_attempt -> choose_paid_option optionId: free options and download run at once; a paid one runs ${start}. A stopped Move: review_stopped_move -> resolve_stopped_move keep, reuse_saved_frames or dismiss${has('resume_queue') ? '. Queue paused (get_activity paused): resume_queue' : ''}`
		}),
		...(has('set_color') && {
			recolor:
				'inspect_character section colors (owner is the item or body each material colors; section items lists their materials) -> set_color material and variant (a variant, swatch, #rrggbb or tint:; for a shade like dark red, a #rrggbb darker than its color) -> render_frames to show it -> save_outfit to keep the look'
		}),
		...(has('delete_trash_entry') && {
			trash:
				'trash_wardrobe_item (itemIds and tryOn looks from list_try_on_looks in one entry), trash_move_or_state, trash_outfit or trash_character -> list_trash -> restore_asset_from_trash or restore_character_from_trash. Only when the user asks to free Trash or delete for good: delete_trash_entry. With Cloud Sync connected, trashing also leaves other devices, so the user approves it in PixelDoll; delete_trash_entry always asks'
		}),
		...(has('edit_item') && {
			organize:
				'inspect_character section items (hides, untucks, hiddenBy, favorite) and section categories -> edit_item (hides, untuck, slot, favorite), edit_slot (add, edit, show, hide, move, trash), randomize_look or edit_identity outfitId -> render_frames. Free fixes before paid ones: match_colors, restore_item_views, accept_item_issues'
		}),
		...(has('set_preferences') && {
			settings: `get_account_status for the plan, balance and granted access. get_preferences -> set_preferences only for what the user asks (creation and export defaults, wardrobe, mount, theme, language, panel, audio, tips); edit_or_delete_prompt_suggestions; reset_preferences_or_delete_suggestions restores defaults.${has('connect_pixellab') ? ' PixelLab: connect_pixellab asks the user to connect or replace the key in PixelDoll (you never see it); disconnect_pixellab forgets it after their approval.' : ''} AI app access: open_studio, then tell the user. Updates: get_release_notes -> install_app_update`
		}),
		...(has('get_sync_status') && {
			sync: `get_sync_status (characterId adds its earlier versions)${has('manage_sync') ? ' -> manage_sync sync. Conflicts: resolve_sync_conflict keep this, other or both; earlier version: apply_sync_revision. Deleted in the cloud: list_cloud_recovery -> restore_from_cloud. manage_or_delete_cloud_copy disconnect, rebuild or delete. Choices that reach other devices need the user to approve them in PixelDoll' : ''}${has('import_cloud_folder') ? '. Downloaded cloud folder ZIPs: import_cloud_folder' : ''}${has('connect_cloud_sync') ? '. Connecting: connect_cloud_sync (the user approves, then signs in in their browser) -> get_activity' : '. Connecting: open_studio cloud'}`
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
			play: 'set_play_role characterId (alone reads the choices): role with clipId, ridingPose, walkWhileAttacking, waist -> render_frames playRole or mounted true to see it; render_play_sequence mode and steps (walk east, jump, attack) to see it play. set_view shows the user a move, direction, frame or a Play view (mode)'
		}),
		...(has('edit_frame_pixels') && {
			pixels:
				'Free fixes before a paid redraw. read_frame_pixels (item or body, clipId, direction, frame) -> edit_frame_pixels with its revision (pixels in palette colors, or shift) or edit_rig_joints -> render_frames. Larger edits: export_frames -> edit the PNG -> replace_frames dryRun -> again with its revision; restore_frames undoes hand edits. Frame size: adjust_frame; directions and mirrors: edit_character_directions (dryRun first)'
		}),
		...(has('plan_import') && {
			import:
				'Character ZIP: inspect_local_character_zip -> import_local_character archiveSha256 (directions and mirrored choose views). Items, an outfit, Moves or States into the open character: plan_import kind items or moves -> apply_import importable ids (free); a motion row redraws with add_move importedMotion (paid). PixelLab: import_pixellab_character dryRun lists States -> again with standingStateId, moveStateIds, poseStateIds, directions, mirrored'
		}),
		...(has('export_library_backup') && {
			backup:
				'export_library_backup (archive N saves archived data pack N); preview_library_backup -> restore_library_backup planId (keepArchived keeps archived data)'
		}),
		capture: `render_frames characterId, optional clipId (a Move or State; omit for the standing pose, or the first move when there is none) and directions. Free and read-only, also for the demo. ${DIRECTION_WORDS}`,
		export: `export_character characterId, engine (${EXPORT_ENGINES.join(', ')})${delivery === 'folder' ? '. Omit delivery to save to the approved folder; use picker only when the user asks to choose a location' : `${delivery ? ` and delivery ${delivery}` : ''}. Use delivery folder when listed, or picker`}; download is the last resort. Only delivery verified is complete; for started, tell the user to check their downloads. options playOnce, actionLayers and rpgMakerWalk match Studio's Export choices. export_item, export_move and share_media (clipId all, direction all for sheets) save the same way`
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
	pixels: 'Edit pixels, joints, frames and directions.',
	import: 'Bring in characters, items, Moves or States.',
	backup: 'Export, preview or restore library backups.',
	capture: 'Render saved character frames.',
	export: 'Deliver spritesheets and other artifacts.'
};

export async function overview(
	signal: AbortSignal,
	session: string | undefined,
	transport: ToolTransport,
	delivery?: string,
	topic?: string
): Promise<ToolResult> {
	await ready(signal);
	const has = (tool: string) => isListed(transport, tool);
	const available = recipes(has, delivery);
	const topics = [...Object.keys(available), 'guide', 'tips', 'unavailable'];
	if (topic === 'unavailable') return { data: { unavailableTools: unavailableTools(transport) } };
	if (topic === 'guide') return { data: { guide: GUIDE } };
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
	const open = doc.id
		? {
				id: doc.id,
				name: view.project?.manifest.name ?? '',
				editable: isEditableCharacter(doc.id)
			}
		: null;
	const next: NextStep[] = open?.editable
		? [
				{
					tool: 'inspect_character',
					why: 'Read slots, items, moves and directions of the open character.',
					args: { characterId: open.id }
				},
				NEW_CHARACTER
			]
		: [{ tool: 'list_characters', why: 'Find a character to work on.' }, NEW_CHARACTER];
	return {
		data: {
			app: 'PixelDoll',
			version: __APP_VERSION__,
			transport,
			...(transport === 'desktop'
				? {
						guide:
							'Describe only visible images. Accept only with imageDelivery.status delivered. If partial, fetch nextImageIndex; if omitted, ask the user to review in Studio. Recover a lost paid start reply with the same start and requestId. Never re-price to recover or resend an unknown outcome. See topic guide for the full rules.'
					}
				: { guide: GUIDE }),
			connection: {
				connected,
				tier: accountTier(app.balance),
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
			budget: await (await import('./paid/index.ts')).paidBudget(session),
			tabRole: queue.role,
			topics,
			characters: store.projects.length,
			recipes: Object.fromEntries(
				Object.keys(available).map((key) => [key, RECIPE_INDEX[key as keyof typeof RECIPE_INDEX]])
			),
			studioOnly: studioOnlyFor(),
			next: next.filter((step) => has(step.tool)) as unknown as ToolResult['data']
		}
	};
}
