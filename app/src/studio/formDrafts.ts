import type { PickedReference } from '../lib/image/reference.ts';
import type { ItemDrawing } from '../lib/rig/rig.ts';
import type { CharacterDraft } from './characterConfig.ts';
import type { StandingItemModel } from '../lib/items/items.ts';
export interface NewLooksDraft {
	category: string;
	name: string;
	prompt: string;
	count?: number;
	model?: StandingItemModel;
	reference?: PickedReference;
	advanced: boolean;
	creating: boolean;
	referenceLoading: boolean;
}

// In-memory form values survive switching Studio tabs or opening Connect. Never persisted or exported; New character
// also saves its own text and choices (creatorDraft.ts).
export const formDrafts: {
	/** Try on keeps a draft for each character, including a pending purchase's original form. */
	newLooks: Map<string, NewLooksDraft>;
	/** New item's input, kept when its screen is left and restored when it opens again from the same place (the slot,
	 *  description and item it was opened with) for the same character. */
	item?: {
		projectId: string;
		sourceGroup: string;
		sourcePrompt: string;
		sourceItem?: string;
		referenceItemId?: string;
		slot: string;
		prompt: string;
		color: string;
		name: string;
		/** A fit method chosen in Advanced; none follows the plan. */
		method?: import('../lib/items/items.ts').Method;
		model?: StandingItemModel;
		reference?: PickedReference;
		referencePending?: boolean;
		advanced: boolean;
	};
	character?: CharacterDraft;
	/** New state's input, kept when its screen is left and restored when it opens again for the same character. */
	state?: {
		projectId: string;
		source: import('./stateGenerationSource.ts').StateSourceFrame;
		/** Only the override. The suggestion follows the current source and available names. */
		name: string;
		advanced: boolean;
		description: string;
		/** The Riding pose idea is pressed, so the State is named and reviewed as a riding stance. */
		riding: boolean;
		model: import('./stateGenerationPlan.ts').StateGenerationModel;
		modelEdited: boolean;
		reference?: PickedReference;
	};
	itemGeneration?: {
		projectId: string;
		clipId: string;
		selected: string[];
		choice?: ItemDrawing;
		overrides?: Partial<Record<string, ItemDrawing>>;
	};
	setup?: {
		projectId: string;
		looks: string;
		restAnim: string;
		failedReference?: string;
		recoveryAlternates?: string[];
	};
	/** New move's input, kept when its screen is left and restored when it opens again for the same character and the same
	 *  saved move to redraw or copy (none for a new move). */
	move?: {
		projectId: string;
		/** The saved move the form was opened to redraw, else ''. */
		redraw: string;
		copyOf?: string;
		copyName?: string;
		copyBack?: boolean;
		/** The saved move whose starting artwork another attempt at its copy keeps. */
		startFromMove?: string;
		advancedOpen?: boolean;
		picker?: string;
		/** A saved move to redraw whose ready-made action is restored once the character's body is known. */
		restoreOnBody?: string;
		modelChoice?: import('./moveAnimationOptions.ts').MoveAnimationModel;
		modelPreference?: import('./moveAnimationOptions.ts').MoveAnimationModel;
		savedCustomFrames?: number;
		frameChoice?: number | null;
		regeneration?: { id: string; seed: number; activityScope?: string };
		skeletonRetry?: NonNullable<ReturnType<typeof import('./create.ts').skeletonMoveReview>>;
		action: string;
		/** False for the automatic opening suggestion, which typing may still detach. */
		templatePicked?: boolean;
		replace: boolean;
		text: string;
		dirs?: import('../lib/store/manifest.ts').DirectionName[];
		source?: import('./moveSource.ts').MoveSourceSelection;
		animation?: import('./moveAnimationOptions.ts').MoveAnimationOptions;
		frameReferences?: import('./moveAnimationOptions.ts').MoveFrameReferences<
			import('../lib/image/reference.ts').PickedReference
		>;
		loop?: boolean;
	};
} = { newLooks: new Map() };

/** Whether a creator kept input that a reload would clear. */
export const hasKeptForms = () =>
	!!(formDrafts.character || formDrafts.item || formDrafts.state || formDrafts.move) ||
	[...formDrafts.newLooks.values()].some((form) => !!(form.prompt || form.name || form.reference));

/** Each creator keeps one draft, so a form opened fresh is kept only once it differs from how it opened: visiting a
 *  creator without changing anything must not replace the draft kept from another visit. */
export function keepOnceChanged(restored: boolean) {
	let kept = restored;
	let opening: string | undefined;
	const keep = (draft: object) => {
		if (kept) return true;
		const current = JSON.stringify(draft);
		opening ??= current;
		return (kept = current !== opening);
	};
	/** A value the screen fills in by itself after opening (a loaded reference, checked views) is part of how it
	 *  opened: the next draft becomes the new starting point. */
	keep.settle = () => {
		if (!kept) opening = undefined;
	};
	return keep;
}
