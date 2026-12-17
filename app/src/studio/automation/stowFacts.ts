// What AI apps read about a held item's stowed look (Studio: Sheathed look): the facings it is drawn in, what Studio's
// free checks flagged, where it hides while stowed, and the price or the reason it cannot be drawn. Everything comes from
// Studio's own offer (stowOffer); only the wording for an agent is here.
import { stowGaps, stowStale } from '../../lib/compose/stow.ts';
import type { StowStop } from '../../lib/items/stow-generate.ts';
import type { Message } from '../../lib/message.ts';
import type { Item, Manifest, Project, StowCheck } from '../../lib/store/manifest.ts';
import { stowOffer, type StowOffer } from '../stowOffer.ts';
import type { Json } from './contract.ts';
import { STOW_CALL, STOW_TOOL } from './stowWords.ts';

/** Why Studio cannot draw a stowed look (the generator's stops), told to an agent. */
const STOPS = {
	missing: () => 'This item no longer exists. Read inspect_character section items.',
	notHeld: () => 'Only an item in a hand slot (a held item) can get a stowed look.',
	unfitted: () =>
		'This item is worn as drawn for another character, so it cannot get a stowed look here.',
	stale: () =>
		'This item was made for an earlier body of this character. Refit it first; inspect_item shows its fit.',
	noArt: () => 'This item needs Standing art before it can get a stowed look.',
	frameHeight: (m) =>
		`Stowed looks need a frame height of at most 256 px, and this character's is ${m.rig.cell.h} px.`,
	tooWide: () => 'This character is too wide for a stowed look.'
} as const satisfies Record<StowStop, (m: Manifest) => string>;

/** The stop stowOffer reported, in English for the agent; a damaged item keeps a plain sentence. */
export function stowStop(m: Manifest, error: Message | string) {
	const reason = typeof error === 'string' ? '' : (error.key.split('.').at(-1) ?? '');
	return Object.hasOwn(STOPS, reason)
		? STOPS[reason as StowStop](m)
		: 'This item cannot get a stowed look as it is saved. Check it in Studio.';
}

const CHECKS = {
	side: 'on the wrong shoulder',
	detached: 'loose parts away from the item',
	small: 'very small',
	length: 'its length differs from the held art',
	palette: 'its colors differ from the held art'
} as const satisfies Record<StowCheck, string>;

/** Where a look hides or is only placed by the body outline, as the price shows it before paying. */
export function stowReachView(
	m: Manifest,
	reach: Extract<StowOffer, { reach: unknown }>['reach']
): { hiddenIn?: Json; approximateIn?: Json } {
	const hidden = stowGaps(m.rig, reach.hidden).map(({ moves, directions }) => ({
		clips: moves,
		// No directions: hidden in every direction of those clips.
		...(directions.length ? { directions } : {})
	}));
	return {
		...(hidden.length ? { hiddenIn: hidden } : {}),
		...(reach.approximate.length ? { approximateIn: reach.approximate } : {})
	};
}

/** inspect_item's `stowedLook` of a held item. `live` is Studio's session state for it (stowDrawing, stowUnsaved). */
export function stowFacts(
	project: Project,
	item: Item,
	live: { drawing?: boolean; unsaved?: boolean } = {}
): Json {
	const m = project.manifest,
		look = item.stow,
		offer = stowOffer(project, item.id);
	const flagged = Object.fromEntries(
		Object.entries(look?.checks ?? {}).map(([dir, checks]) => [
			dir,
			(checks ?? []).map((check) => CHECKS[check] ?? check)
		])
	);
	const session = {
		...(live.drawing ? { drawing: true } : {}),
		...(live.unsaved
			? {
					unsaved: true,
					unsavedNote: `A drawn look was not saved. ${STOW_CALL}, this itemId and maxGenerations 0 saves it at no charge while PixelDoll stays open.`
				}
			: {})
	};
	if ('error' in offer) return { saved: !!look, ...session, cannotDraw: stowStop(m, offer.error) };
	// A look with every view drawn is only ever drawn again: its price is the redraw's, and the call says so.
	const complete = !!look && offer.views.drawn.length > 0 && !offer.views.missing.length;
	return {
		saved: !!look,
		drawn: offer.views.drawn,
		missing: offer.views.missing,
		...(look && stowStale(m, item)
			? {
					stale: true,
					staleNote: 'The item changed after this look was drawn. Redraw to match it.'
				}
			: {}),
		...(Object.keys(flagged).length
			? { flagged, flaggedNote: 'Flagged views still show. Look at them before a paid redraw.' }
			: {}),
		...stowReachView(m, offer.reach),
		...session,
		price: {
			tool: STOW_TOOL,
			args: { itemId: item.id, stowed: true, ...(complete ? { fix: 'redraw' } : {}) },
			...(complete ? { redraw: true } : {}),
			generations: offer.gens,
			...(offer.missing
				? { missingViewsOnly: { directions: offer.missing.dirs, generations: offer.missing.gens } }
				: {}),
			minimumTier: offer.minimumTier
		}
	};
}
