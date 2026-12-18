import type { PickedReference } from '../lib/image/reference.ts';
import type { ItemDrawing } from '../lib/rig/rig.ts';
import type { CharacterDraft } from './characterConfig.ts';
import type { StandingItemModel } from '../lib/items/items.ts';
export interface NewLooksDraft {
	open: boolean;
	category: string;
	name: string;
	prompt: string;
	count?: number;
	model?: StandingItemModel;
	defaultModel?: StandingItemModel;
	reference?: PickedReference;
	advanced: boolean;
	creating: boolean;
	referenceLoading: boolean;
}

// In-memory form values survive switching Studio tabs or opening Connect. Never persisted or exported; New character
// also saves its own text and choices (creatorDraft.ts).
export const formDrafts: {
	newLooks?: Map<string, NewLooksDraft>;
	item?: {
		projectId: string;
		sourceGroup: string;
		sourcePrompt: string;
		sourceItem?: string;
		group: string;
		slot: string;
		prompt: string;
		color: string;
		name: string;
		method?: import('../lib/items/items.ts').Method;
		model?: StandingItemModel;
		reference?: import('../lib/image/reference.ts').PickedReference;
	};
	character?: CharacterDraft;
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
	move?: {
		projectId: string;
		reopen?: true;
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
		replace: boolean;
		text: string;
		dirs?: import('../lib/store/manifest.ts').DirectionName[];
		source?: import('./moveSource.ts').MoveSourceSelection;
		poseStyle?: 'visible-side-v1';
		animation?: import('./moveAnimationOptions.ts').MoveAnimationOptions;
		frameReferences?: import('./moveAnimationOptions.ts').MoveFrameReferences<
			import('../lib/image/reference.ts').PickedReference
		>;
		loop?: boolean;
	};
} = {};
