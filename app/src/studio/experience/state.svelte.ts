/** Presentation state only. Projects, saves and paid workflows stay in Studio state. */
import { cancelStartupUpdate } from '../../lib/startup-update.ts';
import { resolveZoom, type SceneCamera } from './zoom.ts';
import type { MountLegMode } from './mountLegs.ts';
import { readMountPreferences } from './mountStorage.ts';
import { livePreferences } from './liveSettings.ts';
import { layout, type Screen } from './geometry.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';
import { panelSettings } from './panelSettings.svelte.ts';
export type WorldMode = 'preview' | 'topdown' | 'side';
/** The creation flows shown as a creation screen in the Studio's shell. */
export type CreationFlow = 'state' | 'item' | 'move';
/** A stage frozen on one frame of a clip and one facing, shown instead of the Studio's playback (ui.anim, ui.dir, ui.frame,
 *  ui.playing), which it never writes. */
export interface FrozenFrame {
	clip: string;
	/** Index into the clip's frames. */
	frame: number;
	direction: DirectionName;
}
const saved = readMountPreferences();
const liveSaved = livePreferences.read();
export const experience = $state({
	screen: 'characters' as Screen,
	/** The open creation screen: its flow, its character, the window its Back returns to and, for New move, the saved
	 *  move it redraws. */
	creation: null as {
		flow: CreationFlow;
		projectId: string;
		returnTo: 'clip' | null;
		redraw?: string;
	} | null,
	/** A creation screen's presentation override: the stage reads it before the Studio's playback state. */
	frozen: null as FrozenFrame | null,
	/** New item's slot, marked with corner brackets on every figure of the stage (creation/slotBracket.ts). */
	slotMark: null as { slot: string; label: string } | null,
	mode: 'preview' as WorldMode,
	previewPanelOpen: true,
	/** A separate visibility choice for one compact touch visit. Null shares Preview's visibility. */
	livePanelOpen: null as boolean | null,
	/** A closed panel still slides out over its own space, which the stage takes only once it has gone. */
	panelClosing: false,
	playbackHeight: 0,
	testMount: saved.show,
	showEquippedItems: true,
	/** Stow: held items draw their stowed look (or hide without one) in character selection's cast, Preview and Play. A
	 *  browser preference saved with the mount's (riderPose.ts setStowedPreference), never undone, synced or put in outfits
	 *  or thumbnails; it stays on while no held item is equipped and across characters, like the mount. */
	stowed: saved.stowed,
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
	/** The chosen zoom in CSS px per art px, shared by all views; null shows each view's fit. */
	sceneZoom: null as number | null,
	/** The shared upper zoom bound: twice the largest fit seen this session (zoom.ts zoomCeiling). */
	zoomCeiling: 0,
	/** Latest screen and presentation fits in CSS px per art px (0 until seen); all join the shared zoom ladder. */
	zoomFits: { characters: 0, studio: 0, preview: 0, topdown: 0, side: 0 },
	/** The active Studio camera, published by WorldStage for the world backdrop. */
	sceneCamera: null as SceneCamera | null,
	/** Painted height of the hero above its feet in CSS px; the world scales its horizon to the hero's eye line. */
	heroHeight: 0,
	/** How far Preview raises the feet above the layout's feet line so its floor ring clears the playback bar. */
	lift: 0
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
/** Shows a creation screen in the Studio's shell, on Preview's stage. */
export function openCreation(
	flow: CreationFlow,
	projectId: string,
	returnTo: 'clip' | null = null,
	redraw = ''
) {
	experience.creation = { flow, projectId, returnTo, ...(redraw ? { redraw } : {}) };
	experience.screen = 'creation';
	// Creation screens stand on Preview's stage.
	experience.mode = 'preview';
}
/** Ends the creation screen (to the Studio, unless the caller moves elsewhere) and returns what it was. */
export function closeCreation() {
	const creation = experience.creation;
	experience.creation = null;
	experience.frozen = null;
	experience.slotMark = null;
	if (experience.screen === 'creation') experience.screen = 'studio';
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
	showPlayback = true,
	playbackExtra = 0
) {
	return layout(
		width,
		height,
		experience.screen,
		experience.mode === 'preview' ? experience.playbackHeight : 0,
		panelReserved,
		panelSettings.side,
		showPlayback,
		playbackExtra
	);
}
