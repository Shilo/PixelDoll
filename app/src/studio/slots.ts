// Wardrobe categories per character (pure, node-runnable): every built-in slot and each custom slot is its own category.
// Organization (label, Wardrobe order, Not shown) lives on the character's own Slot definitions in manifest.slots; a built-in
// without one uses its catalog default. Wardrobe order never changes drawing: manifest.slots array order and z stay the
// render contract (docs/design/2026-11-16-slot-system/plan.md §6).
import type {
	Item,
	Manifest,
	Slot,
	SlotIcon,
	SlotProfile,
	ZOverride
} from '../lib/store/manifest.ts';
import {
	createSlot,
	DEFAULT_WARDROBE_ORDER,
	exportSlotIds,
	EXPORT_SLOT_NAMES,
	animalCategoryOf,
	savedProfile,
	SLOTS,
	slotLadder,
	type AnimalCategory
} from '../lib/items/slots.ts';
import { humanoidBody } from '../lib/rig/rig.ts';
import type { SuggestionListKey } from './promptSuggestionDefaults.ts';
import { windowsDeviceName } from '../lib/export/paths.ts';
import { defaultFollowJoint } from '../lib/compose/follow.ts';
import { hidesOf, oppositeHands } from '../lib/runtime/paperdoll.js';
import { BASE_CLOTHES, UNDERWEAR_CLOTHES } from './model.ts';
import { LocalizedError, message, type Message } from '../lib/message.ts';
import type { WhisperKey } from 'whisper-i18n/svelte';

/** The frozen character: never a Wardrobe category. */
export const BASE_KEY = 'body';
export const BASE_LABEL = 'Base';
export const ACCESSORY = 'Accessory';
export const MAX_LABEL = 24;
export const MAX_HINT = 120;

export interface Category {
	key: string;
	label: string;
	profile: SlotProfile;
	custom: boolean;
	/** Not shown in Wardrobe (organization only: never unequips, never leaves exports). */
	hidden: boolean;
	order: number;
}

const BUILTIN = new Map(SLOTS.map((s) => [s.id, s]));
export const isBuiltin = (key: string) => key !== BASE_KEY && BUILTIN.has(key);
/** Keys no custom slot may take: every built-in (shown or not) and Base, even when absent from this character, and every
 *  built-in's export name (Hands exports as hands), so a new custom category never needs an export suffix. */
const RESERVED = new Set<string>([
	BASE_KEY,
	'base',
	...BUILTIN.keys(),
	...DEFAULT_WARDROBE_ORDER,
	...EXPORT_SLOT_NAMES.values()
]);

/** The character's own definition, else the catalog default (not a copy: never mutate the result). */
export const slotDef = (m: Pick<Manifest, 'slots'> | undefined, key: string): Slot | undefined =>
	m?.slots.find((s) => s.id === key) ?? BUILTIN.get(key);
export const profileOf = (m: Pick<Manifest, 'slots'> | undefined, key: string): SlotProfile => {
	const def = slotDef(m, key);
	return savedProfile(def?.profile) ?? (isBuiltin(key) ? (key as SlotProfile) : 'accessory');
};
export function slotLabel(m: Pick<Manifest, 'slots'> | undefined, key: string): string {
	if (key === BASE_KEY) return BASE_LABEL;
	return slotDef(m, key)?.label ?? BUILTIN.get(key)?.label ?? key;
}

export const slotProfileLabelKeys = {
	body: 'studioSlots.labels.base',
	head: 'studioSlots.labels.head',
	hair: 'studioSlots.labels.hair',
	face_acc: 'studioSlots.labels.face',
	torso_inner: 'studioSlots.labels.body',
	arms: 'itemPane.hands',
	arm_acc: 'studioSlots.labels.arm_acc',
	legs: 'studioSlots.labels.legs',
	feet: 'studioSlots.labels.feet',
	back: 'studioSlots.labels.back',
	main_hand: 'studioSlots.labels.mainHand',
	off_hand: 'studioSlots.labels.offHand',
	facial_hair: 'studioSlots.labels.facialHair',
	torso_outer: 'studioSlots.labels.outerwear',
	underwear: 'studioSlots.labels.underwear',
	waist: 'studioSlots.labels.waist',
	neck: 'studioSlots.labels.neck',
	shoulders: 'studioSlots.labels.shoulders',
	accessory: 'studioSlots.labels.accessory'
} as const satisfies Record<SlotProfile, WhisperKey>;

/** The categories a four-legged character starts with (animalSlots). */
export const animalLabelKeys = {
	saddle: 'studioSlots.labels.saddle',
	armor: 'studioSlots.labels.armor',
	head: 'studioSlots.labels.head',
	neck: 'studioSlots.labels.neck',
	back: 'studioSlots.labels.back',
	legs: 'studioSlots.labels.legs',
	tail: 'studioSlots.labels.tail'
} as const satisfies Record<AnimalCategory, WhisperKey>;
/** The English names its own three start with: shown translated until the person renames the category. */
const ANIMAL_LABELS: Partial<Record<string, string>> = {
	saddle: 'Saddle',
	armor: 'Armor',
	tail: 'Tail'
};

export function slotLabelMessage(
	m: Pick<Manifest, 'slots'> | undefined,
	key: string
): Message | string {
	const label = slotLabel(m, key);
	if (key === BASE_KEY || BUILTIN.get(key)?.label === label)
		return message(slotProfileLabelKeys[key as SlotProfile]);
	if (ANIMAL_LABELS[key] === label) return message(animalLabelKeys[key as AnimalCategory]);
	return label;
}

/** The prompt ideas a category offers: an animal's gear on a four-legged character, else its behavior's. */
export function suggestionListOf(
	m: Pick<Manifest, 'slots' | 'rig'> | undefined,
	key: string
): SuggestionListKey {
	const profile = profileOf(m, key);
	const animal = m && !humanoidBody(m.rig) && animalCategoryOf(key, profile);
	return animal ? `animal.${animal}` : `item.${profile === 'body' ? 'accessory' : profile}`;
}
/** Icons a custom category may choose, in Wardrobe order then the generic ones. Base is not a category, so it is left out. */
export const ICON_CHOICES = [
	'head',
	'hair',
	'face_acc',
	'torso_inner',
	'arms',
	'legs',
	'feet',
	'back',
	'main_hand',
	'off_hand',
	'facial_hair',
	'torso_outer',
	'underwear',
	'waist',
	'neck',
	'shoulders',
	'arm_acc',
	'accessory',
	'saddle',
	'armor',
	'paw',
	'tail',
	'tag',
	'star',
	'gem'
] as const satisfies readonly SlotIcon[];

const ICON_LABEL_KEYS: Record<SlotIcon, WhisperKey> = {
	...slotProfileLabelKeys,
	saddle: 'studioSlots.labels.saddle',
	armor: 'studioSlots.labels.armor',
	paw: 'studioSlots.icons.paw',
	tail: 'studioSlots.labels.tail',
	tag: 'studioSlots.icons.tag',
	star: 'studioSlots.icons.star',
	gem: 'studioSlots.icons.gem'
};
export const iconLabelMessage = (icon: SlotIcon): Message => message(ICON_LABEL_KEYS[icon]);

/** A slot's drawing: its own custom choice, else its behavior's icon (old custom slots, built-ins). */
export const iconOf = (m: Pick<Manifest, 'slots'> | undefined, key: string): SlotIcon =>
	savedProfile(slotDef(m, key)?.icon) ?? (key === BASE_KEY ? 'body' : profileOf(m, key));

const defaultOrder = (key: string) => {
	const i = (DEFAULT_WARDROBE_ORDER as readonly string[]).indexOf(key);
	return i < 0 ? DEFAULT_WARDROBE_ORDER.length : i;
};
/** Every category of a character in Wardrobe order (shown and not shown), Base excluded. Ties keep catalog then key order. */
export function categories(m: Pick<Manifest, 'slots'>): Category[] {
	const customs = m.slots.filter(
		(s) => s.id !== BASE_KEY && s.class !== 'base' && !isBuiltin(s.id)
	);
	const defs = [...[...BUILTIN.keys()].filter(isBuiltin).map((k) => slotDef(m, k)!), ...customs];
	return defs
		.map((s) => {
			const custom = !isBuiltin(s.id);
			return {
				key: s.id,
				label: slotLabel(m, s.id),
				profile: profileOf(m, s.id),
				custom,
				hidden: s.wardrobeHidden ?? (custom ? false : (BUILTIN.get(s.id)!.wardrobeHidden ?? false)),
				order: s.wardrobeOrder ?? defaultOrder(s.id)
			};
		})
		.sort(
			(a, b) =>
				a.order - b.order ||
				defaultOrder(a.key) - defaultOrder(b.key) ||
				(a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
		);
}
/** Categories Wardrobe shows: not hidden, or holding items or attempts (hiding never makes work unreachable). */
export const shownCategories = (m: Pick<Manifest, 'slots'>, busy: ReadonlySet<string>) =>
	categories(m).filter((c) => !c.hidden || busy.has(c.key));

// ---------- what a category holds ----------
export interface SlotUse {
	/** Saved items, including fitted variants. */
	items: number;
	/** Attempts being made or waiting for review. */
	making: number;
	/** Stopped, failed or uncertain attempts still listed in Activity. */
	stopped: number;
}
export interface DraftRef {
	rigId: string;
	slot: string;
	phase: 'running' | 'review' | 'failed';
}
export function slotUse(
	m: Pick<Manifest, 'items'>,
	projectId: string,
	key: string,
	drafts: readonly DraftRef[]
): SlotUse {
	const mine = drafts.filter((d) => d.rigId === projectId && d.slot === key);
	return {
		items: m.items.filter((it) => it.slot === key).length,
		making: mine.filter((d) => d.phase !== 'failed').length,
		stopped: mine.filter((d) => d.phase === 'failed').length
	};
}
export const isEmpty = (u: SlotUse) => !u.items && !u.making && !u.stopped;
const n = (count: number, one: string, many = one + 's') => `${count} ${count === 1 ? one : many}`;
/** "2 items and 1 stopped attempt", or '' when empty. */
export function useText(u: SlotUse): string {
	const parts = [
		u.items && n(u.items, 'item'),
		u.making && n(u.making, 'item being made', 'items being made'),
		u.stopped && n(u.stopped, 'stopped attempt')
	].filter(Boolean) as string[];
	return parts.length < 2
		? (parts[0] ?? '')
		: `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

export function slotUseMessages(use: SlotUse): Message[] {
	const parts: Message[] = [];
	if (use.items) parts.push(message('export.count.items', { count: use.items }));
	if (use.making) parts.push(message('studioSlots.use.making', { count: use.making }));
	if (use.stopped) parts.push(message('studioSlots.use.stopped', { count: use.stopped }));
	return parts;
}
/** Why a category cannot be hidden, deleted or change behavior now, or '' when it is empty. */
export function busyReason(label: string, u: SlotUse, action: string): string {
	if (isEmpty(u)) return '';
	return `${label} has ${useText(u)}. Only an empty category can ${action}${u.stopped ? '; dismiss stopped attempts in Activity first' : ''}.`;
}

export function slotBusyMessage(
	label: string,
	use: SlotUse,
	action: 'hide' | 'delete' | 'reattach' | 'hideWardrobe',
	items: string,
	stopped: string
): Message | '' {
	const keys = {
		hide: 'studioSlots.busy.hide',
		delete: 'studioSlots.busy.delete',
		reattach: 'studioSlots.busy.reattach',
		hideWardrobe: 'studioSlots.busy.hideWardrobe'
	} as const;
	return isEmpty(use) ? '' : message(keys[action], { label, items, stopped });
}
// ---------- names and keys ----------
export const cleanLabel = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
const fold = (s: string) => cleanLabel(s).toLowerCase();
/** The category already using this name (case-insensitive, trimmed), Base included. */
export function labelOwner(
	m: Pick<Manifest, 'slots'>,
	label: string,
	except?: string
): Category | { key: typeof BASE_KEY; label: string } | undefined {
	const want = fold(label);
	if (!want) return;
	if (want === fold(BASE_LABEL)) return { key: BASE_KEY, label: BASE_LABEL };
	return categories(m).find((c) => c.key !== except && fold(c.label) === want);
}
/** Accessory, then Accessory 2, Accessory 3, ...: the first name no category uses. */
export function nextLabel(m: Pick<Manifest, 'slots'>, base = ACCESSORY): string {
	for (let i = 1; ; i++) {
		const label = i === 1 ? base : `${base} ${i}`;
		if (!labelOwner(m, label)) return label;
	}
}
/** A permanent, portable key suggested once from a name: lowercase ASCII words joined by underscores, never a built-in or
 *  Windows device name; names without Latin letters get "slot". Numbered (_2, _3) when taken, hidden built-ins included. */
export function keyFor(m: Pick<Manifest, 'slots'>, label: string): string {
	let base = label
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '')
		.slice(0, 32)
		.replace(/_+$/, '');
	if (!base) base = 'slot';
	else if (!/^[a-z]/.test(base)) base = `slot_${base}`.slice(0, 32);
	if (windowsDeviceName(base)) base = `${base}_slot`;
	const taken = new Set([...RESERVED, ...m.slots.map((s) => s.id.toLowerCase())]);
	// Adding a category must leave existing exported category names usable.
	for (const id of exportSlotIds(m.slots).values()) taken.add(id.toLowerCase());
	for (let i = 1; ; i++) {
		const key = i === 1 ? base : `${base}_${i}`;
		if (!taken.has(key)) return key;
	}
}
/** A label problem, or '' when it can be used. */
export function labelProblem(m: Pick<Manifest, 'slots'>, label: string, except?: string) {
	const clean = cleanLabel(label);
	if (!clean) return new LocalizedError('Enter a name.', 'studioSlots.enterName');
	if (clean.length > MAX_LABEL) return tooLong(MAX_LABEL);
	const owner = labelOwner(m, clean, except);
	if (owner)
		return new LocalizedError(`${owner.label} already exists.`, 'studioSlots.nameExists', {
			name: owner.label
		});
	return null;
}

const tooLong = (count: number) =>
	new LocalizedError(`Use at most ${count} characters.`, 'studioSlots.tooLong', { count });

// Words PixelDoll itself controls: the hint describes the item, never the background, keying, pose or hands.
const PROTECTED =
	/\b(background|chroma|green ?screen|magenta|transparent|alpha|mannequin|pose|posed|skeleton|keep every|unchanged|frame layout|frame count|sprite ?sheet|grid layout|packed grid|red dot|hand marked)\b/i;
export const cleanHint = (s: string) => s.replace(/\s+/g, ' ').trim();
/** A creative hint problem, or '' when it can be used. */
export function hintProblem(hint: string) {
	const clean = cleanHint(hint);
	if (clean.length > MAX_HINT) return tooLong(MAX_HINT);
	if (/[{}<>]/.test(clean))
		return new LocalizedError('Describe the item in plain words.', 'studioSlots.plainHint');
	const word = clean.match(PROTECTED)?.[0];
	if (word)
		return new LocalizedError(
			`PixelDoll handles “${word}” itself. Describe only the item.`,
			'studioSlots.protectedHint',
			{ word }
		);
	return null;
}

/** What a character's frozen body wears, from its stored looks text: a nude body makes removable underwear useful. */
export function baseClothesNote(looks: string | undefined): Message | '' {
	if (looks?.includes(BASE_CLOTHES)) return '';
	if (looks?.includes(UNDERWEAR_CLOTHES)) return message('studioSlots.baseUnderwear');
	return message('studioSlots.baseClothes');
}

// ---------- edits (in place on the open manifest; the Studio wraps each in one undo step) ----------
type Editable = Pick<Manifest, 'slots' | 'rig' | 'items' | 'presets'>;

const unknownSlot = (slot: string) =>
	new LocalizedError(`Unknown equipment slot: ${slot}`, 'studioSlots.errors.unknownSlot', { slot });

/** Insert a definition by z, after any slot with the same z, so an existing draw order never changes. */
function insertByZ(m: Pick<Manifest, 'slots'>, slot: Slot) {
	const at = m.slots.findLastIndex((s) => s.z <= slot.z);
	m.slots.splice(at + 1, 0, slot);
}
/** A category's settings as this character resolves them (a built-in's ladder copy includes its per-rig hand order). */
function resolved(m: Editable, key: string): Slot {
	const s = m.slots.find((x) => x.id === key) ?? slotLadder(m.rig).find((x) => x.id === key);
	if (!s || key === BASE_KEY) throw unknownSlot(key);
	return structuredClone(s);
}
/** The character's own definition of a built-in, created from the rig's ladder on first organization. */
function own(m: Editable, key: string): Slot {
	const found = m.slots.find((s) => s.id === key);
	if (found) return found;
	const fresh = slotLadder(m.rig).find((s) => s.id === key);
	if (!fresh) throw unknownSlot(key);
	insertByZ(m, fresh);
	return fresh;
}
const shownEnd = (m: Pick<Manifest, 'slots'>, busy: ReadonlySet<string>) =>
	Math.max(-1, ...shownCategories(m, busy).map((c) => c.order)) + 1;

export function setHidden(m: Editable, key: string, hidden: boolean, busy: ReadonlySet<string>) {
	if (key === BASE_KEY)
		throw new LocalizedError(
			'Base is always part of the character.',
			'studioSlots.errors.baseAlwaysShown'
		);
	const wasShown = shownCategories(m, busy).some((c) => c.key === key),
		end = shownEnd(m, busy);
	const s = own(m, key);
	s.wardrobeHidden = hidden;
	// Shown again: it joins the end of the list people see.
	if (!hidden && !wasShown) s.wardrobeOrder = end;
}
/** Move a shown category to `to` among the shown ones. The shown list is small, so it is renumbered 0, 1, 2, ...: exports
 *  require non-negative whole numbers. Only definitions whose number changes are written. */
export function moveCategory(m: Editable, key: string, to: number, busy: ReadonlySet<string>) {
	const shown = shownCategories(m, busy),
		rest = shown.filter((c) => c.key !== key);
	if (rest.length === shown.length) return;
	const keys = rest.map((c) => c.key);
	keys.splice(Math.max(0, Math.min(rest.length, to)), 0, key);
	keys.forEach((k, i) => {
		if (shown.find((c) => c.key === k)!.order !== i) own(m, k).wardrobeOrder = i;
	});
}

export interface NewSlot {
	/** Blank: the next free Accessory name. */
	label?: string;
	/** A category whose supported settings the new one copies (not its items); none: worn, over basic clothing. */
	like?: string;
	/** None: the plain tag, never the icon of the category it copies. */
	icon?: SlotIcon;
}
/** Add a custom category; returns its permanent key. */
export function addCustom(m: Editable, o: NewSlot, busy: ReadonlySet<string>): string {
	const label = cleanLabel(o.label ?? '') || nextLabel(m);
	const problem = labelProblem(m, label);
	if (problem) throw problem;
	const key = keyFor(m, label);
	const source = o.like ? resolved(m, o.like) : 'accessory';
	const slot = createSlot(key, source, label);
	// A copy is organized and drawn as its own category: only behavior and depth come from the source.
	slot.wardrobeHidden = false;
	slot.wardrobeOrder = shownEnd(m, busy);
	delete slot.promptTemplate;
	if (o.icon) slot.icon = o.icon;
	insertByZ(m, slot);
	return key;
}
export function renameCustom(m: Editable, key: string, label: string) {
	const s = m.slots.find((x) => x.id === key);
	if (!s || isBuiltin(key) || key === BASE_KEY)
		throw new LocalizedError('Built-in names stay fixed.', 'studioSlots.errors.fixedName');
	const problem = labelProblem(m, label, key);
	if (problem) throw problem;
	s.label = cleanLabel(label);
}
export function setHint(m: Editable, key: string, hint: string) {
	const s = m.slots.find((x) => x.id === key);
	if (!s || isBuiltin(key))
		throw new LocalizedError(
			'Only custom categories take a creative hint.',
			'studioSlots.errors.fixedHint'
		);
	const problem = hintProblem(hint);
	if (problem) throw problem;
	const clean = cleanHint(hint);
	if (clean) s.promptTemplate = clean;
	else delete s.promptTemplate;
}
/** Behavior a custom category can take: a built-in's supported settings, or plain worn clothing. */
export const BEHAVIORS: { profile: Exclude<SlotProfile, 'body'>; label: string }[] = [
	{ profile: 'accessory', label: 'Over basic clothing' },
	...DEFAULT_WARDROBE_ORDER.filter((k) => BUILTIN.has(k)).map((k) => ({
		profile: k as Exclude<SlotProfile, 'body'>,
		label: `Like ${BUILTIN.get(k)!.label ?? k}`
	}))
];

export function behaviorLabelMessage(profile: Exclude<SlotProfile, 'body'>, slot: string): Message {
	return profile === 'accessory'
		? message('slotsSheet.overBasicClothing')
		: message('studioSlots.likeSlot', { slot });
}
/** Replace a custom category's attachment settings with `src`'s, keeping its name, organization, icon and hint. */
function rebuild(
	m: Editable,
	key: string,
	src: Slot | 'accessory',
	keep?: Pick<Slot, 'profile' | 'origin'>
) {
	const at = m.slots.findIndex((x) => x.id === key),
		cur = m.slots[at];
	const next = createSlot(key, src, cur.label);
	if (keep) {
		if (keep.profile) next.profile = keep.profile;
		if (keep.origin) next.origin = keep.origin;
		else delete next.origin;
	}
	next.wardrobeHidden = cur.wardrobeHidden;
	next.wardrobeOrder = cur.wardrobeOrder;
	if (cur.icon) next.icon = cur.icon;
	else delete next.icon;
	if (cur.promptTemplate) next.promptTemplate = cur.promptTemplate;
	else delete next.promptTemplate;
	m.slots.splice(at, 1);
	insertByZ(m, next);
}
/** Change what a custom category generates and how it attaches. Callers check it is empty first: baked frames never move. */
export function setBehavior(m: Editable, key: string, profile: Exclude<SlotProfile, 'body'>) {
	if (!m.slots.some((x) => x.id === key) || isBuiltin(key))
		throw new LocalizedError(
			'Built-in behavior stays fixed; add a custom copy.',
			'studioSlots.errors.fixedBehavior'
		);
	rebuild(m, key, profile === 'accessory' ? 'accessory' : resolved(m, profile));
}
const sideOf = (s: Slot) => (s.anchor === 'hand_l' ? 'left' : 'right');
/** A held custom category's hand. Built-in held slots keep their hand; a copy may use the other one. The whole attachment
 *  (depths, behind-the-body depth and side-specific order) comes from the built-in holding with that hand, so the item
 *  layers like one held there; what it generates (its behavior) stays. */
export function setHand(m: Editable, key: string, side: 'left' | 'right') {
	const s = m.slots.find((x) => x.id === key);
	if (!s || isBuiltin(key) || s.class !== 'held')
		throw new LocalizedError(
			'Only held custom categories choose a hand.',
			'studioSlots.errors.fixedHand'
		);
	if (sideOf(s) === side) return;
	rebuild(m, key, resolved(m, side === 'left' ? 'off_hand' : 'main_hand'), {
		profile: s.profile,
		origin: s.origin
	});
}

/** Draw order a custom category can take: directly above any other category or Base, in drawing order. */
export function drawingOrder(
	m: Pick<Manifest, 'slots'>
): { key: string; label: string; z: number }[] {
	const keys = [BASE_KEY, ...categories(m).map((c) => c.key)];
	const index = (k: string) => {
		const i = m.slots.findIndex((s) => s.id === k);
		return i < 0 ? Infinity : i;
	};
	return keys
		.map((key) => ({ key, label: slotLabel(m, key), z: slotDef(m, key)!.z }))
		.sort((a, b) => a.z - b.z || index(a.key) - index(b.key));
}
/** The category drawn directly below this one, or '' when it draws lowest. */
export function drawsAbove(m: Pick<Manifest, 'slots'>, key: string): string {
	const order = drawingOrder(m),
		at = order.findIndex((x) => x.key === key);
	return at > 0 ? order[at - 1].key : '';
}

/** The categories an item's layer rules can name: "When worn, hide" (every other category holding items, except the other
 *  hand, which Two-handed owns) and the categories its category tucks that it can show whole instead. */
export function layerRuleChoices(m: Manifest, item: Item) {
	const others = m.slots
		.filter((s) => s.id !== BASE_KEY && s.id !== item.slot && m.items.some((x) => x.slot === s.id))
		.map((s) => s.id);
	const opposite = oppositeHands(m, item.slot),
		hides = hidesOf(m, item);
	return {
		hide: others.filter((slot) => !opposite.includes(slot)),
		untuck: (m.slots.find((s) => s.id === item.slot)?.clips ?? []).filter(
			(slot) => others.includes(slot) && !hides.includes(slot)
		)
	};
}

/** Restore the category's authored front depth and, for a custom left-hand category, its near-side order. */
export function defaultFrontOrder(m: Pick<Manifest, 'rig' | 'slots'>, item: Item): ZOverride[] {
	const slot = m.slots.find((entry) => entry.id === item.slot);
	if (!slot) return [];
	const builtin = isBuiltin(slot.id);
	const leftHeld = slot.class === 'held' && slot.anchor === 'hand_l';
	const templateId = builtin ? slot.id : leftHeld ? 'off_hand' : undefined;
	const template = templateId && slotLadder(m.rig).find((entry) => entry.id === templateId);
	const defaults = template
		? (template.zOverrides ?? [])
				.filter((rule) => rule.layer === 'fg')
				.map((rule) => ({ ...rule, z: rule.z + (builtin ? 0 : slot.z - template.z) }))
		: [];
	const authoredDepth = slot.zOverrides?.some(
		(rule) =>
			rule.layer === 'fg' && !rule.dir && !rule.anim && rule.cell == null && rule.z === slot.z
	);
	if (
		!builtin &&
		(authoredDepth || item.layers.some((layer) => layer.role === 'fg' && layer.z !== slot.z))
	)
		defaults.push({ layer: 'fg', z: slot.z });
	return defaults;
}

/** Draw a custom category's front directly above `above`: between it and the next depth, or at its depth just after it.
 *  The whole front moves together, items already made included: the undirected front override becomes the new depth and
 *  every directional or per-frame front override (a copied hand's near-side order, a manual layer move) shifts by the same
 *  step, so its relative order is kept. Back layers keep their depth (a cape's back stays behind the body). Future items
 *  start at the slot's depth, which is the same value. */
export function setDrawsAbove(m: Editable, key: string, above: string) {
	const at = m.slots.findIndex((x) => x.id === key);
	if (at < 0 || isBuiltin(key) || key === above)
		throw new LocalizedError(
			'Built-in drawing order stays fixed.',
			'studioSlots.errors.fixedDrawOrder'
		);
	const s = m.slots[at],
		base = slotDef(m, above);
	if (!base) throw unknownSlot(above);
	const others = drawingOrder(m).filter((x) => x.key !== key);
	const higher = others.filter((x) => x.z > base.z).map((x) => x.z);
	const next = higher.length ? Math.min(...higher) : base.z + 20;
	const z = next - base.z >= 2 ? Math.floor((base.z + next) / 2) : base.z;
	const step = z - s.z;
	m.slots.splice(at, 1);
	s.z = z;
	if (z === base.z) {
		// Same depth: drawn after `above` (array order breaks ties), materialized so the tie has a position.
		if (isBuiltin(above)) own(m, above);
		const after = m.slots.findIndex((x) => x.id === above);
		m.slots.splice(after + 1, 0, s);
	} else insertByZ(m, s);
	const undirected = (o: ZOverride) => !o.dir && !o.anim && o.cell == null;
	s.zOverrides = [
		...(s.zOverrides ?? [])
			.filter((o) => !(o.layer === 'fg' && undirected(o)))
			.map((o) => (o.layer === 'fg' ? { ...o, z: o.z + step } : o)),
		{ layer: 'fg', z }
	];
}
/** A custom category's settings form. `hand` only for held behavior; `above` only when the person picked a drawing order:
 *  otherwise a new behavior or hand draws at its own default depth. */
export interface SlotSettings {
	label: string;
	profile: Exclude<SlotProfile, 'body'>;
	icon: SlotIcon;
	hand?: 'left' | 'right';
	/** The joint a worn category's items follow in moves without their frames; its anchor when unset. */
	joint?: NonNullable<Slot['joint']>;
	above?: string;
	hint: string;
}
/** Whether saving these settings changes how new items attach (only an empty category may). */
export function changesAttachment(
	m: Pick<Manifest, 'slots'>,
	key: string,
	o: SlotSettings
): boolean {
	const s = m.slots.find((x) => x.id === key);
	if (!s) return false;
	if (o.profile !== (savedProfile(s.profile) ?? 'accessory')) return true;
	return s.class === 'held' && !!o.hand && o.hand !== sideOf(s);
}
/** Apply a custom category's whole settings form as one edit: callers run it on a copy, so a refused part changes nothing. */
export function applySettings(m: Editable, key: string, o: SlotSettings) {
	const s = m.slots.find((x) => x.id === key);
	if (!s || isBuiltin(key) || key === BASE_KEY)
		throw new LocalizedError(
			'Built-in categories can only be shown, hidden or moved.',
			'studioSlots.errors.fixedSettings'
		);
	if (cleanLabel(o.label) !== s.label) renameCustom(m, key, o.label);
	if (o.profile !== (savedProfile(s.profile) ?? 'accessory')) setBehavior(m, key, o.profile);
	const now = m.slots.find((x) => x.id === key)!;
	if (now.class === 'held' && o.hand) setHand(m, key, o.hand);
	if (o.above && o.above !== drawsAbove(m, key)) setDrawsAbove(m, key, o.above);
	setIcon(m, key, o.icon);
	setHint(m, key, o.hint);
	// Only where items are missing frames: attachment, depth and generation keep the anchor.
	const after = m.slots.find((x) => x.id === key)!;
	if (after.class !== 'held' && o.joint && o.joint !== defaultFollowJoint(after))
		after.joint = o.joint;
	else delete after.joint;
}
/** Only a custom category's drawing changes: built-ins always show their behavior's icon. */
export function setIcon(m: Pick<Manifest, 'slots'>, key: string, icon: SlotIcon) {
	const s = m.slots.find((x) => x.id === key);
	if (!s || isBuiltin(key) || key === BASE_KEY)
		throw new LocalizedError(
			'Built-in icons stay fixed; add a custom copy.',
			'studioSlots.errors.fixedIcon'
		);
	s.icon = icon;
}
/** Remove an empty custom category and outfit entries naming it. Callers check it is empty first. */
export function deleteCustom(m: Editable, key: string) {
	if (isBuiltin(key) || key === BASE_KEY)
		throw new LocalizedError(
			'Built-in categories can only be hidden.',
			'studioSlots.errors.fixedRemoval'
		);
	if (m.items.some((it) => it.slot === key))
		throw new LocalizedError(
			'Move its items to the Trash first.',
			'studioSlots.errors.nonemptyRemoval'
		);
	m.slots = m.slots.filter((s) => s.id !== key);
	for (const item of m.items) {
		if (item.hides) item.hides = item.hides.filter((id) => id !== key);
		if (item.untucks) {
			item.untucks = item.untucks.filter((id) => id !== key);
			if (!item.untucks.length) delete item.untucks;
		}
	}
	for (const slot of m.slots) {
		if (slot.hides) slot.hides = slot.hides.filter((id) => id !== key);
		if (slot.clips) slot.clips = slot.clips.filter((id) => id !== key);
	}
	for (const p of m.presets) delete p.items[key];
}
