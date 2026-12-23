/** Presentation state only. Projects, saves and paid workflows stay in Studio state. */
import { cancelStartupUpdate } from '../../lib/startup-update.ts';
import { resolveZoom, type SceneCamera } from './zoom.ts';
import type { MountLegMode } from './mountLegs.ts';
import { readMountPreferences } from './mountStorage.ts';
import { livePreferences } from './liveSettings.ts';
import { layout, PREVIEW_EXTRA, previewPlaybackHeight, type Screen } from './geometry.ts';
import { holdScreenOpener } from './focus.ts';
import type { DirectionName, Rig } from '../../lib/rig/rig.ts';
import type { Img } from '../../lib/image/png.ts';
import type { PlayStep } from './playStep.ts';
import { panelSettings } from './panelSettings.svelte.ts';
export type WorldMode = 'preview' | 'topdown' | 'side';
/** The creation flows shown as a creation screen: New state, New item, New looks and New move in the Studio's shell, New character in
 *  Characters'. */
export type CreationFlow = 'state' | 'item' | 'looks' | 'move' | 'character';
/** The editable panel supplies the current import action. Character imports choose a source first. Where the open
 *  character can be drawn on (drawing.svelte.ts canDraw), `draw` adds Draw beside From file in the import menu,
 *  and `pixellab` adds From PixelLab. */
export type CreationImport = () =>
	| {
			disabled: boolean;
			label: string;
			open?: () => void;
			draw?: () => void;
			extract?: (files: readonly File[]) => void;
			pixellab?: () => void;
	  }
	| undefined;
/** What New character stands on its stage while it is made: the body's size and facings, or the reference image. */
export interface UnbornSubject {
	/** Body size in px (the source canvas the model draws into). */
	body: number;
	view: NonNullable<Rig['view']>;
	frame: number;
	frameGuide: boolean;
	/** The kept facings; a mirrored one is drawn from its partner. */
	facings: { id: DirectionName; mirrored: boolean }[];
	/** A side camera's one horizontal facing and its angle, drawn in profile. */
	side?: { direction: 'east' | 'west'; angle: number; label: string };
	/** A four-legged body: the guide stands an animal in profile instead of the figure. */
	fourLegged?: boolean;
	reference?: { url: string; width: number; height: number };
	/** Once Ready, the made character's standing south frame, shown in place of the mannequin. */
	made?: Img;
	/** The typed name, else '' (the nameplate then says New character). */
	name: string;
}
/** A stage frozen on one frame of a clip and one facing, shown instead of the Studio's playback (ui.anim, ui.dir, ui.frame,
 *  ui.playing), which it never writes. */
export interface FrozenFrame {
	clip: string;
	/** A redraw can start from saved body views that are not cells in any clip. */
	original?: ReadonlyMap<DirectionName, Img>;
	/** Index into the clip's frames. */
	frame: number;
	direction: DirectionName;
}
const saved = readMountPreferences();
const liveSaved = livePreferences.read();
export const experience = $state({
	screen: 'characters' as Screen,
	/** The open creation screen: its flow, its character ('' for New character, which has none yet), what its Back returns
	 *  to (a move's View and edit window; for New character the Studio it was opened from, else Characters) and, for New
	 *  move, the saved move it redraws. */
	creation: null as {
		flow: CreationFlow;
		projectId: string;
		returnTo: 'clip' | 'studio' | null;
		mode: WorldMode;
		redraw?: string;
		/** Focus the panel choice shown on the stage, when the editable panel is mounted. */
		inspect?: () => void;
		importShortcut?: CreationImport;
		selectFrame?: (index: number) => void;
		customStart?: string;
		minimumSheet?: number;
	} | null,
	/** New character's subject, drawn on Characters' stage while the screen is open. */
	unborn: null as UnbornSubject | null,
	/** The visible viewport's height on a creation screen (a phone keyboard shortens it), else 0. */
	visibleHeight: 0,
	/** A creation screen's presentation override: the stage reads it before the Studio's playback state. */
	frozen: null as FrozenFrame | null,
	/** New item or New looks' slot, marked on every figure of the stage (creation/slotBracket.ts). */
	slotMark: null as { slot: string; label: string } | null,
	mode: 'preview' as WorldMode,
	previewPanelOpen: true,
	/** A separate visibility choice for one compact touch visit. Null shares Preview's visibility. */
	livePanelOpen: null as boolean | null,
	/** A closed panel still slides out over its own space, which the stage takes only once it has gone. */
	panelClosing: false,
	playbackHeight: 0,
	mountShown: saved.show,
	showEquippedItems: true,
	/** Stow: held items draw their stowed look (or hide without one) in character selection's cast, Preview and Play. A
	 *  browser preference saved with the mount's (riderPose.ts setStowedPreference), never undone, synced or put in outfits
	 *  or thumbnails; it stays on while no held item is equipped and across characters, like the mount. */
	stowed: saved.stowed,
	/** A linked mount that can fly carries the rider in the air in Preview (Mount settings). Play flies with its own Fly. */
	flying: saved.flying,
	/** Characters whose mount attacks in Play instead of them (Mount settings, Attack with). */
	mountAttacks: saved.mountAttacks,
	mountLegs: saved.legs as MountLegMode,
	/** The Riding pose per character ID; a character without one rides with Ride or Standing. */
	ridingPoses: saved.poses,
	/** The Preview selection a rider pose replaced, restored on dismount. */
	riderPoseReplaced: null as { projectId: string; clip: string; pose: string } | null,
	/** The Live Views clip chosen per character ID and action (liveRoles.ts); a missing one plays Automatic. */
	liveRoles: liveSaved.roles,
	liveLayering: liveSaved.layering ?? {},
	mountLegIssue: '',
	presentation: 'animation' as string,
	/** The chosen zoom in CSS px per world unit, shared by all views; null shows each view's fit. */
	sceneZoom: null as number | null,
	/** The shared upper zoom bound: at least 800%, or twice the largest fit seen this session (zoom.ts zoomCeiling). */
	zoomCeiling: 8,
	/** Latest screen and presentation fits in CSS px per world unit (0 until seen); all join the shared zoom ladder. */
	zoomFits: { characters: 0, studio: 0, preview: 0, topdown: 0, side: 0 },
	/** The Play step of the Studio stage on screen, for its facing (automation set_view). */
	play: null as PlayStep | null,
	/** The active Studio camera, published by WorldStage for the world backdrop. */
	sceneCamera: null as SceneCamera | null
});

/** One screen's view of the shared zoom, given its current fit; the other screen's fit joins the ladder. */
export function sharedZoom(screen: 'characters' | 'studio', fit: number) {
	return resolveZoom(
		experience.sceneZoom,
		fit || 1,
		Object.values(experience.zoomFits),
		experience.zoomCeiling
	);
}
export function customize() {
	closeCreation();
	experience.screen = 'studio';
	experience.mode = 'preview';
}
export function characters() {
	closeCreation();
	experience.screen = 'characters';
}
/** Shows a creation screen: in the Studio's shell on Preview's stage, or New character on Characters' stage. */
export function openCreation(
	flow: CreationFlow,
	projectId: string,
	returnTo: 'clip' | 'studio' | null = null,
	redraw = ''
) {
	if (experience.screen !== 'creation') holdScreenOpener();
	const mode = experience.creation?.mode ?? experience.mode;
	experience.frozen = null;
	experience.slotMark = null;
	experience.creation = { flow, projectId, returnTo, mode, ...(redraw ? { redraw } : {}) };
	experience.screen = 'creation';
	// The Studio's creation screens stand on Preview's stage.
	if (flow !== 'character') experience.mode = 'preview';
}
/** New character is open: the creation screen hosted on Characters. */
export const creatingCharacter = () =>
	experience.screen === 'creation' && experience.creation?.flow === 'character';
/** Ends the creation screen (to the screen it stands on, unless the caller moves elsewhere) and returns what it was. */
export function closeCreation() {
	const creation = experience.creation;
	experience.creation = null;
	experience.frozen = null;
	experience.slotMark = null;
	experience.unborn = null;
	if (experience.screen === 'creation')
		experience.screen =
			creation?.flow === 'character' && creation.returnTo !== 'studio' ? 'characters' : 'studio';
	return creation;
}
export function setMode(mode: WorldMode) {
	if (mode !== 'preview') cancelStartupUpdate();
	experience.mode = mode;
}

export function setPanelOpen(open: boolean) {
	if (experience.mode !== 'preview' && experience.livePanelOpen !== null)
		experience.livePanelOpen = open;
	else experience.previewPanelOpen = open;
}

export function panelIsOpen() {
	return experience.mode === 'preview'
		? experience.previewPanelOpen
		: (experience.livePanelOpen ?? experience.previewPanelOpen);
}

export function experienceLayout(
	width: number,
	height: number,
	panelReserved = panelIsOpen() || experience.panelClosing,
	showPlayback = true
) {
	const characters = creatingCharacter();
	const place = (heightOfBar: number) =>
		layout(
			width,
			height,
			experience.screen,
			heightOfBar,
			panelReserved,
			panelSettings.side,
			showPlayback,
			experience.screen !== 'characters' && !characters ? PREVIEW_EXTRA : 0,
			{
				characters,
				visible: experience.visibleHeight,
				minimumSheet: experience.creation?.minimumSheet
			}
		);
	if (experience.mode !== 'preview' || characters || !showPlayback) return place(0);
	const base = place(0);
	if (experience.screen !== 'studio' && base.sheet) return place(experience.playbackHeight);
	const reserved = previewPlaybackHeight(base);
	return reserved === base.playbackHeight ? base : place(reserved);
}
