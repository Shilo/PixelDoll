// Free wardrobe organization: an item's layer rules, slot and favorite; categories; color matches, view restores, accepted
// checks and random looks. Each tool calls the Studio function its control uses, so Undo reverses it the same way. Studio
// toggles and quiet refusals become set semantics and refusals with a code here.
import { displayMessage } from '../../lib/i18n.ts';
import { LocalizedError, message } from '../../lib/message.ts';
import { queue } from '../../lib/pixellab/queue.ts';
import { hidesOf } from '../../lib/compose/compose.ts';
import { followJoint } from '../../lib/compose/follow.ts';
import { savedProfile } from '../../lib/items/slots.ts';
import type {
	DirectionName,
	Item,
	Manifest,
	SlotIcon,
	SlotProfile
} from '../../lib/store/manifest.ts';
import {
	acceptItemIssues,
	addSlot,
	copyFromSource,
	deleteSlot,
	doc,
	groupRandomChoices,
	hideSlot,
	itemSlotTargets,
	matchItemPalette,
	matchStateColors,
	moveItemToSlot,
	moveSlot,
	moving,
	randomize,
	randomizeColors,
	randomizeGroup,
	restoreFromDesign,
	saveSlotSettings,
	setKeepInHand,
	settingUp,
	shared,
	showSlot,
	showSlotAt,
	toggleHide,
	toggleUntuck
} from '../state.svelte.ts';
import { healthOf, itemAcceptWaits } from '../model.ts';
import { categories, isBuiltin, layerRuleChoices, slotDef, type SlotSettings } from '../slots.ts';
import { favoritesPreference } from '../favoritesPreference.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	unknownSlot,
	type AgentErrorCode,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { categorySummary, editingSaved, historyStep, saved, wardrobeItem } from './freeTools.ts';
import { heldItem } from './stowWords.ts';

const savedItem = (m: Manifest, id: unknown) => {
	const item = m.items.find((entry) => entry.id === id);
	if (!item || !wardrobeItem(m, item))
		throw new AgentError(`No saved Wardrobe item "${String(id)}" on this character.`, 'not_found');
	return item;
};

/** A Studio refusal with an agent code by its translation key; anything else is rethrown as it is. */
function refusal(error: unknown, codes: Record<string, AgentErrorCode>): never {
	if (error instanceof LocalizedError && Object.hasOwn(codes, error.translation.key))
		throw new AgentError(error.message, codes[error.translation.key]);
	throw error;
}

/** Move or setup work still running holds the free per-view fixes, as in Studio's item panel. */
function requireNoRepair() {
	if ((moving.spec && !moving.done) || (settingUp.spec && !settingUp.done))
		throw new AgentError(
			'A Move, pose or rig setup is running. Wait for it to settle, then try again.',
			'busy'
		);
}

const MOVE_REFUSALS: Record<string, AgentErrorCode> = {
	'wardrobe.itemMoving': 'busy',
	'wardrobe.itemMoveBusy': 'busy',
	'wardrobe.itemNotReady': 'not_ready',
	'wardrobe.itemMoveChanged': 'not_ready',
	'state.theCharacterChangedMeanwhileTryAgain': 'not_ready',
	'history.saveFailed': 'failed'
};

type Rules = Record<string, boolean>;

/** Every rule is checked against the item's choices, as its final hides leave them, before anything changes. */
function checkRules(m: Manifest, item: Item, hides: Rules, untuck: Rules) {
	const current = hidesOf(m, item),
		choices = layerRuleChoices(m, item);
	for (const [slot, hide] of Object.entries(hides))
		if (!choices.hide.includes(slot) && (hide || !current.includes(slot)))
			throw new AgentError(
				`"${slot}" is no hide choice for this item. Choices: ${choices.hide.join(', ') || 'none'}. The other hand is set with set_item_handedness.`,
				'not_found'
			);
	const hidden = new Set(current);
	for (const [slot, hide] of Object.entries(hides)) hidden[hide ? 'add' : 'delete'](slot);
	const tucked = m.slots.find((s) => s.id === item.slot)?.clips ?? [];
	for (const slot of Object.keys(untuck)) {
		if (hidden.has(slot))
			throw new AgentError(`"${slot}" is hidden by this item, so it cannot show under it.`);
		if (!tucked.includes(slot) || !(choices.untuck.includes(slot) || current.includes(slot)))
			throw new AgentError(
				`"${slot}" is not tucked under this item. Choices: ${choices.untuck.join(', ') || 'none'}.`,
				'not_found'
			);
	}
}

function itemRules(m: Manifest, item: Item, characterId: string) {
	return {
		characterId,
		itemId: item.id,
		slot: item.slot,
		hides: hidesOf(m, item),
		untucks: item.untucks ?? [],
		...(heldItem(m, item) ? { keepInHand: !!item.keepInHand } : {}),
		favorite: favoritesPreference(characterId).read().includes(item.id)
	};
}

const BEHAVIOR_OF = (m: Manifest, key: string, profile: SlotProfile) => {
	const own = slotDef(m, key)!;
	if (profile === (savedProfile(own.profile) ?? 'accessory')) return own;
	return profile === 'accessory' ? undefined : slotDef(m, profile);
};

/** A custom category's whole settings form, as the Studio form starts it, with the given changes. */
function settingsWith(m: Manifest, key: string, args: Record<string, unknown>): SlotSettings {
	const own = slotDef(m, key)!;
	const profile =
		(args.worksLike as Exclude<SlotProfile, 'body'> | undefined) ??
		(savedProfile(own.profile) as Exclude<SlotProfile, 'body'> | undefined) ??
		'accessory';
	const behavior = BEHAVIOR_OF(m, key, profile);
	const held = behavior?.class === 'held';
	if (held && args.followJoint !== undefined)
		throw new AgentError('A held category follows its hand: give hand, not followJoint.');
	if (!held && args.hand !== undefined) throw new AgentError('Only a held category takes a hand.');
	return {
		label: (args.name as string | undefined) ?? own.label ?? key,
		profile,
		icon:
			(args.icon as SlotIcon | undefined) ?? savedProfile(own.icon ?? own.profile) ?? 'accessory',
		...(held
			? {
					hand:
						(args.hand as 'left' | 'right' | undefined) ??
						(behavior.anchor === 'hand_l' ? 'left' : 'right')
				}
			: {
					joint: (args.followJoint as SlotSettings['joint']) ?? followJoint(behavior) ?? 'neck'
				}),
		...(args.drawsAbove !== undefined && { above: String(args.drawsAbove) }),
		hint: (args.hint as string | undefined) ?? own.promptTemplate ?? ''
	};
}

function category(m: Manifest, key: unknown) {
	const found = categories(m).find((c) => c.key === key);
	if (!found)
		throw unknownSlot(
			String(key),
			categories(m).map(({ key }) => key)
		);
	return found;
}

const NEEDS: Record<string, string[]> = {
	edit: ['slot'],
	show: ['slot'],
	hide: ['slot'],
	move: ['slot', 'position'],
	trash: ['slot']
};

/** edit_item stowedLook remove: Studio's Remove on a held item's stowed look, one step of Studio Undo. */
async function removeStowedLook(id: string, item: Item, signal: AbortSignal): Promise<ToolResult> {
	const { stowBusy, takeOffStowedLook } = await import('../stowLook.svelte.ts');
	if (!item.stow) throw new AgentError('This item has no stowed look to remove.', 'not_found');
	if (stowBusy(id, item.id))
		throw new AgentError(
			'This stowed look is being drawn or saved. Follow get_activity, then try again.',
			'busy'
		);
	checkAbort(signal);
	try {
		await takeOffStowedLook(id, item.id);
	} catch (error) {
		if (error instanceof LocalizedError) throw new AgentError(error.message, 'busy');
		throw error;
	}
	return {
		data: {
			characterId: id,
			itemId: item.id,
			changed: ['stowedLook'],
			stowedLook: 'removed',
			history: { undo: historyStep(doc.undo) },
			note: 'The item now hides while stowed. undo brings the look back until PixelDoll reloads; after that it is gone, and drawing it again is paid.',
			...(await saved())
		}
	};
}

export const wardrobeTools: Record<string, ToolHandler> = {
	async edit_item(args, signal) {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const m = project.manifest,
			item = savedItem(m, args.itemId);
		const hides = (args.hides ?? {}) as Rules,
			untuck = (args.untuck ?? {}) as Rules;
		const rules = Object.keys(hides).length + Object.keys(untuck).length;
		if (args.stowedLook !== undefined) {
			if (
				rules ||
				args.keepInHand !== undefined ||
				args.slot !== undefined ||
				args.favorite !== undefined
			)
				throw new AgentError('Remove the stowed look in its own call.');
			return removeStowedLook(id, item, signal);
		}
		const kept = args.keepInHand as boolean | undefined;
		if (!rules && kept === undefined && args.slot === undefined && args.favorite === undefined)
			throw new AgentError('Give hides, untuck, keepInHand, slot, favorite or stowedLook.');
		if ((rules || kept !== undefined) && args.slot !== undefined)
			throw new AgentError('Move the item in its own call, then set its layer rules.');
		if (kept !== undefined && !heldItem(m, item))
			throw new AgentError(
				'Only an item in a hand slot (a held item) can stay in hand.',
				'unsupported'
			);
		checkRules(m, item, hides, untuck);
		const target = args.slot as string | undefined;
		if (target !== undefined && target !== item.slot) {
			const targets = itemSlotTargets(m, item).map(({ key }) => key);
			if (!targets.length)
				throw new AgentError(
					'This item cannot move to another slot now (the demo, another move running, or an item whose slot fixes its shape).',
					'unsupported'
				);
			if (!targets.includes(target)) throw unknownSlot(target, targets);
		}
		checkAbort(signal);
		const changed: string[] = [];
		for (const [slot, hide] of Object.entries(hides))
			if (hidesOf(m, savedItem(m, item.id)).includes(slot) !== hide) {
				toggleHide(item.id, slot);
				changed.push(`hides.${slot}`);
			}
		for (const [slot, whole] of Object.entries(untuck))
			if (!!savedItem(m, item.id).untucks?.includes(slot) !== whole) {
				toggleUntuck(item.id, slot);
				changed.push(`untuck.${slot}`);
			}
		if (kept !== undefined && !!item.keepInHand !== kept) {
			setKeepInHand(item.id, kept);
			changed.push('keepInHand');
		}
		if (target !== undefined && target !== item.slot) {
			try {
				await moveItemToSlot(item.id, target, { rethrow: true });
			} catch (error) {
				refusal(error, MOVE_REFUSALS);
			}
			changed.push('slot');
		}
		if (args.favorite !== undefined) {
			const want = args.favorite === true;
			const result = favoritesPreference(id).update((ids) =>
				ids.includes(item.id) === want
					? ids
					: want
						? [...ids, item.id]
						: ids.filter((entry) => entry !== item.id)
			);
			if (!result.saved)
				throw new AgentError(displayMessage(message('wardrobe.favoriteSaveFailed')), 'failed');
		}
		const now = editingSaved(id).project.manifest;
		return {
			data: {
				...itemRules(now, savedItem(now, item.id), id),
				changed,
				...(await saved())
			}
		};
	},
	async edit_slot(args, signal, _session, clientName): Promise<ToolResult> {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const m = project.manifest,
			action = String(args.action);
		for (const key of NEEDS[action] ?? [])
			if (args[key] === undefined) throw new AgentError(`${action} needs ${key}.`);
		checkAbort(signal);
		let key = args.slot as string | undefined,
			changed = true;
		const custom = () => {
			const found = category(m, key);
			if (!found.custom)
				throw new AgentError(
					'Built-in categories can only be shown, hidden or moved. Add a custom one with action add and like.',
					'unsupported'
				);
			return found;
		};
		try {
			switch (action) {
				case 'add': {
					if (args.like !== undefined) category(m, args.like);
					key = addSlot({
						...(args.name !== undefined && { label: String(args.name) }),
						...(args.like !== undefined && { like: String(args.like) }),
						...(args.icon !== undefined && { icon: args.icon as SlotIcon })
					});
					break;
				}
				case 'edit': {
					custom();
					const reason = await saveSlotSettings(key!, settingsWith(m, key!, args));
					if (reason) throw new AgentError(reason, 'not_ready');
					break;
				}
				case 'show': {
					const { hidden } = category(m, key);
					if (args.position !== undefined) showSlotAt(key!, Number(args.position));
					else if (hidden) showSlot(key!);
					else changed = false;
					break;
				}
				case 'hide': {
					if (category(m, key).hidden) {
						changed = false;
						break;
					}
					const reason = await hideSlot(key!);
					if (reason) throw new AgentError(reason, 'not_ready');
					break;
				}
				case 'move': {
					if (category(m, key).hidden)
						throw new AgentError('Show the category first: action show with position.');
					moveSlot(key!, Number(args.position));
					break;
				}
				case 'trash': {
					custom();
					const owned = m.items.filter((it) => it.slot === key).length;
					if (Number(args.itemCount ?? 0) !== owned)
						throw new AgentError(
							owned
								? `This category holds ${owned} saved items, which go to Trash with it. Confirm with itemCount ${owned} only if the user agreed.`
								: 'This category holds no saved items: omit itemCount or pass 0.'
						);
					// Its items go to Trash, so a team library needs the user's approval as trash_wardrobe_item does.
					const { approveSyncedRemoval, requireSyncApproved } = await import('./syncedRemoval.ts');
					const approved = owned
						? await approveSyncedRemoval(
								m.items.filter((it) => it.slot === key).map((it) => it.name),
								clientName,
								signal
							)
						: 'local';
					checkAbort(signal);
					if (owned) requireSyncApproved(approved);
					const reason = await deleteSlot(key!, owned);
					if (reason) throw new AgentError(displayMessage(reason), 'not_ready');
					return { data: { characterId: id, slot: key!, movedToTrash: true, itemsToTrash: owned } };
				}
			}
		} catch (error) {
			// Studio refuses a name, hint, order or behavior before changing anything.
			if (error instanceof LocalizedError) throw new AgentError(error.message);
			throw error;
		}
		const now = editingSaved(id).project.manifest;
		return {
			data: {
				...categorySummary(now, category(now, key), doc.items),
				changed,
				...(await saved())
			}
		};
	},
	async match_colors(args, signal): Promise<ToolResult> {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const m = project.manifest;
		const clip = m.rig.animations.find(({ id }) => id === args.clipId);
		if (!clip) throw new AgentError(`No Move or State "${String(args.clipId)}".`, 'not_found');
		if (args.itemId === undefined) {
			if (clip.kind !== 'state')
				throw new AgentError(
					'Without itemId, give a State: its frames are matched to the body colors. For an item, add itemId and direction.'
				);
			checkAbort(signal);
			const changed = await matchStateColors(clip.id, clip.name ?? clip.id, { rethrow: true });
			return { data: { characterId: id, clipId: clip.id, changed } };
		}
		const item = savedItem(m, args.itemId);
		const direction = args.direction as DirectionName | undefined;
		const view = m.rig.directions.find((d) => d.id === direction);
		if (!view || view.mirrorOf)
			throw new AgentError(
				`Give a drawn direction: ${m.rig.directions
					.filter((d) => !d.mirrorOf)
					.map((d) => d.id)
					.join(', ')}. Mirrored ones follow it.`,
				view ? 'invalid' : 'not_found'
			);
		requireNoRepair();
		const { itemPaletteRepairPlan } = await import('../../lib/items/run.ts');
		let plan;
		try {
			plan = await itemPaletteRepairPlan(id, item.id, clip.id, view.id);
		} catch (error) {
			// The plan explains in plain words why nothing can be matched in this view.
			if (error instanceof Error && !(error instanceof LocalizedError))
				throw new AgentError(error.message);
			throw error;
		}
		checkAbort(signal);
		requireNoRepair();
		await matchItemPalette(id, item.id, clip.id, view.id, plan);
		return {
			data: {
				characterId: id,
				itemId: item.id,
				clipId: clip.id,
				direction: view.id,
				mirrored: m.rig.directions.filter((d) => d.mirrorOf === view.id).map((d) => d.id),
				changedPixels: plan.changedPixels,
				changedFrames: plan.changedFrames,
				changed: true
			}
		};
	},
	async restore_item_views(args, signal): Promise<ToolResult> {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const item = savedItem(project.manifest, args.itemId);
		if (args.from === 'source' && !item.copiedFrom)
			throw new AgentError(
				'Only an item copied from another character has a source. Use from design.'
			);
		if (shared.adding)
			throw new AgentError('Another item is being added or restored. Try again shortly.', 'busy');
		checkAbort(signal);
		if (args.from === 'source') {
			const copiedFrames = await copyFromSource(item.id, { rethrow: true });
			return {
				data: { characterId: id, itemId: item.id, copiedFrames, changed: copiedFrames > 0 }
			};
		}
		const restoredViews = await restoreFromDesign(item.id, { rethrow: true });
		return {
			data: { characterId: id, itemId: item.id, restoredViews, changed: restoredViews.length > 0 }
		};
	},
	async accept_item_issues(args, signal) {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const m = project.manifest,
			item = savedItem(m, args.itemId);
		if (
			item.refit ||
			item.unfitted ||
			healthOf(m, item) !== 'look' ||
			(item.qa?.status !== 'warn' && item.qa?.status !== 'fail')
		)
			throw new AgentError(
				`This item has no check results to accept (health ${healthOf(m, item)}). A refit or unfitted copy needs a new item for this body.`
			);
		if (queue.role === 'follower')
			throw new AgentError(
				'Another PixelDoll tab runs the work queue. Ask the user to switch to it.',
				'busy'
			);
		if (itemAcceptWaits(item.id, id, moving, settingUp))
			throw new AgentError(
				'Work on this character involves the item. Wait for it to settle.',
				'busy'
			);
		const { gapMoves, keepWithoutRefusal } = await import('../../lib/items/run.ts');
		let without: string[] | undefined;
		if (args.withoutMissingMoves === true) {
			without = gapMoves(m, item);
			const why = keepWithoutRefusal(m, item, without);
			if (why) throw new AgentError(why.message);
		}
		checkAbort(signal);
		await acceptItemIssues(id, item.id, structuredClone(item), without);
		return {
			data: { characterId: id, itemId: item.id, accepted: true, keptWithout: without ?? [] }
		};
	},
	async randomize_look(args, signal) {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const m = project.manifest;
		const items = args.items !== false,
			colors = args.colors === true;
		if (!items && !colors) throw new AgentError('Set items or colors true.');
		const slot = args.slot as string | undefined;
		if (slot !== undefined) category(m, slot);
		checkAbort(signal);
		if (items && slot !== undefined) {
			if (!groupRandomChoices(slot, colors).length)
				throw new AgentError(`Slot "${slot}" has no other item to wear.`, 'not_ready');
			randomizeGroup(slot, colors);
		} else if (items) randomize(colors);
		else {
			const owners = (slot !== undefined ? [doc.items[slot]] : Object.values(doc.items)).filter(
				(owner): owner is string => m.materials.some((mat) => mat.owner === owner && !mat.linkTo)
			);
			if (!owners.length)
				throw new AgentError('Nothing worn there has colors to change.', 'not_ready');
			const name = slot !== undefined && m.items.find((it) => it.id === owners[0])?.name;
			randomizeColors(
				owners,
				name
					? message('colorSections.randomLowerColors', { lower: name })
					: message('colorSections.randomAllColors')
			);
		}
		return {
			data: {
				characterId: id,
				worn: { ...doc.items },
				colors: { ...doc.variants },
				...(await saved())
			}
		};
	}
};
