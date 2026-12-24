import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import catalog from '../../src/studio/automation/catalog.json';
import {
	playChoices,
	type LiveRoleChoices,
	type PlayChoices
} from '../../src/lib/store/playChoices.ts';
import type { MountResolution } from '../../src/studio/experience/mountSource.ts';
import { AgentError } from '../../src/studio/automation/contract.ts';
import { assertToolSupported } from '../../src/studio/automation/toolCatalog.ts';
import { nextSteps } from '../../src/studio/automation/next.ts';
import { characterCost, newCharacter, seedInputs } from '../../src/studio/costEstimate.ts';
import { characterDraftWithDefaults, creationDefaults } from '../../src/studio/creationSettings.ts';
import { autoFrame, facingOf } from '../../src/studio/characterConfig.ts';

const KEY = 'pk_live_0123456789abcdef';

const s = vi.hoisted(() => ({
	app: {
		key: '',
		keyRejected: false,
		balance: null as unknown,
		balanceError: '',
		balanceAt: 0
	},
	refreshBalance: vi.fn(),
	ui: {
		theme: 'dark',
		anim: 'walk',
		dir: 'south',
		frame: 0,
		playing: true,
		all: true,
		sheet: null as string | null
	},
	comparingLook: false,
	lazy: vi.fn((load: () => Promise<unknown>) => load()),
	/** The modal window over View frames or the stage, such as Settings or an enlarged frame. */
	modal: null as object | null,
	doc: { id: 'rig-a' },
	store: { project: null as unknown },
	saveMountLink: vi.fn(async () => {}),
	experience: {
		screen: 'studio',
		mode: 'preview',
		mountShown: false,
		mountLegs: 'far',
		stowed: false,
		sceneZoom: null as number | null,
		zoomFits: { studio: 2, preview: 2, topdown: 0, side: 0 },
		play: null as object | null
	},
	/** The full-height panel of a very small window, over the stage. */
	panelOnly: false,
	setTheme: vi.fn(() => true),
	showFrame: vi.fn(),
	customize: vi.fn(),
	setMode: vi.fn((mode: string) => (s.experience.mode = mode)),
	stowSaved: true,
	setStowed: vi.fn((on: boolean) => ((s.experience.stowed = on), s.stowSaved)),
	resetSettings: vi.fn(async () => [] as string[]),
	saveCreation: vi.fn(() => true),
	saveExport: vi.fn(),
	changeAudio: vi.fn(() => true),
	openSettings: vi.fn(),
	openSettingsAccount: vi.fn(),
	/** The Play choices saved per character, and each save's result. */
	play: {} as Record<string, PlayChoices | undefined>,
	savePlay:
		vi.fn<
			(id: string, change: (play: PlayChoices) => PlayChoices) => Promise<PlayChoices | undefined>
		>(),
	loadedMount: vi.fn(async (): Promise<MountResolution> => ({ kind: 'loading' })),
	setShowMount: vi.fn(() => true),
	playRoles: {} as Record<string, { clip: string; directions: string[] }[]>,
	jobs: [] as Record<string, unknown>[],
	selectLanguage: vi.fn(async () => true),
	panel: { side: 'right', autoHide: true },
	setPanel: vi.fn(() => true),
	showTipsAgain: vi.fn(),
	updateSuggestions: vi.fn((_list: string, update: (list: object) => object) => !!update({})),
	resetSuggestionLists: vi.fn(() => true),
	recentProblems: [] as { id: string; at: number; problem: object }[]
}));

vi.mock('whisper-i18n/svelte', () => ({ getLocales: () => ['en', 'de'] }));
vi.mock('../../src/lib/i18n.ts', async () => {
	const { readable } = await import('svelte/store');
	return { languagePreference: readable(undefined), selectLanguage: s.selectLanguage };
});
vi.mock('../../src/studio/experience/panelSettings.svelte.ts', () => ({
	panelSettings: s.panel,
	setPanelSettings: s.setPanel
}));
vi.mock('../../src/studio/tips/tips.svelte.ts', () => ({
	showTipsAgain: s.showTipsAgain,
	tipsEnabled: true
}));

vi.mock('../../src/lib/app.svelte.ts', () => ({ app: s.app, refreshBalance: s.refreshBalance }));
vi.mock('../../src/lib/pwa.ts', async () => {
	const { writable } = await import('svelte/store');
	return { pwa: writable({ available: null }) };
});
vi.mock('../../src/lib/renderer.ts', () => ({ isDesktop: () => false }));
vi.mock('../../src/lib/lazy.ts', () => ({ lazy: s.lazy }));
vi.mock('../../src/studio/StageNote.svelte', () => ({ default: {} }));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	queue: { role: 'leader', snapshot: () => ({ jobs: s.jobs }) }
}));
vi.mock('../../src/lib/store/workspace-mode.ts', () => ({ workspaceCopy: false }));
vi.mock('../../src/lib/store/export-settings.ts', () => ({
	readExportSettings: async () => ({
		engine: 'generic',
		dressedCharacterSheets: false,
		actionLayers: false,
		playOnce: ['death']
	}),
	saveExportSetting: s.saveExport
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: s.doc,
	store: s.store,
	ui: s.ui,
	isDemo: () => false,
	refreshShared: vi.fn(),
	saveMountLink: s.saveMountLink,
	savePlay: s.savePlay,
	setTheme: s.setTheme,
	showFrame: s.showFrame
}));
vi.mock('../../src/studio/experience/state.svelte.ts', () => ({
	experience: s.experience,
	customize: s.customize,
	setMode: s.setMode,
	sharedZoom: (_screen: string, fit: number) => ({ min: 1, max: 4 * fit }),
	// Preview fits at 2 here and a Play view at 2.5 (zoom.ts stageFit).
	experienceLayout: () => ({
		short: true,
		panelOnly: s.panelOnly,
		stage: { l: 0, r: 844, t: 0, b: 378.25 },
		feet: { x: 422, y: 205 }
	})
}));
vi.mock('../../src/studio/audio.svelte.ts', () => ({
	audioPreferences: () => ({
		muted: false,
		musicMuted: false,
		effectsMuted: false,
		music: 50,
		effects: 50
	}),
	changeAudioPreferences: s.changeAudio
}));
vi.mock('../../src/studio/settingsDefaults.svelte.ts', async () => {
	const { creationDefaults } = await import('../../src/studio/creationSettings.ts');
	return {
		currentCreationSettings: (section: keyof typeof creationDefaults) => ({
			values: creationDefaults[section],
			valid: true
		}),
		costDefaults: () => ({
			moveModel: creationDefaults.moves.model,
			itemDrawing: creationDefaults.moves.itemDrawing,
			itemModel: creationDefaults.items.model,
			stateModel: creationDefaults.states.model
		}),
		noteCreationSettings: vi.fn(),
		noteExportSettings: vi.fn()
	};
});
vi.mock('../../src/studio/creationSettings.ts', async (original) => ({
	...(await original<typeof import('../../src/studio/creationSettings.ts')>()),
	saveCreationSettings: s.saveCreation
}));
vi.mock('../../src/studio/resetSettings.ts', () => ({ resetSettings: s.resetSettings }));
vi.mock('../../src/studio/promptSuggestions.svelte.ts', () => ({
	defaultSuggestions: () => [],
	promptSuggestions: () => [{ id: 'walk', title: 'Walk', prompt: 'walking' }],
	resetAllSuggestions: () => true,
	resetSuggestionLists: s.resetSuggestionLists,
	updateSuggestions: s.updateSuggestions
}));
vi.mock('../../src/studio/itemVariations.svelte.ts', () => ({
	activeItemVariationComparison: () => (s.comparingLook ? {} : undefined)
}));
vi.mock('../../src/studio/mountPreview.ts', () => ({
	applyRiderPose: vi.fn(),
	setStowed: s.setStowed
}));
vi.mock('../../src/studio/settingsNavigation.svelte.ts', () => ({
	openSettings: s.openSettings,
	openSettingsAccount: s.openSettingsAccount
}));
vi.mock('../../src/studio/report.svelte.ts', () => ({
	jobProblem: () => ({}),
	linkDetailIds: () => ['prompt', 'error'],
	problemReport: (_problem: unknown, include: string[] = []) => ({
		title: 't',
		problem: 'p',
		environment: 'e',
		details: include.length ? `d ${include.join(' ')}` : 'd'
	})
}));
vi.mock('../../src/studio/shownProblems.ts', () => ({ recentProblems: () => s.recentProblems }));
vi.mock('../../src/studio/wardrobeVisibility.svelte.ts', () => ({
	demoItemsShown: () => false,
	setDemoItemsShown: () => true,
	setSharedItemsHiddenForAll: () => true,
	setSharedItemsHiddenForCharacter: () => true,
	sharedItemsHiddenForAll: () => false,
	sharedItemsHiddenForCharacter: () => false
}));
vi.mock('../../src/studio/experience/liveViews.ts', async () => {
	const { liveClips } = await import('../../src/studio/experience/liveRoles.ts');
	return {
		currentLiveLayering: ({ play }: { play?: PlayChoices }) =>
			play?.layering ?? { on: true, waist: 0 },
		currentLiveClips: ({ rig }: { rig: { animations: never[] } }) => liveClips(rig.animations),
		exportPlayRoles: () => s.playRoles
	};
});
vi.mock('../../src/studio/experience/riderPose.ts', () => ({
	activeRiderPose: () => undefined,
	legsKept: () => false,
	riderPoseOptions: () => [
		{ id: 'sit', missing: [] },
		{ id: 'walk', missing: ['north'] }
	],
	setMountLegs: () => true,
	setShowMount: s.setShowMount,
	setFlying: () => true
}));
vi.mock('../../src/studio/mountLink.svelte.ts', () => ({
	mountChoices: () => [
		{ id: 'fixture:griffin', name: 'Griffin (demo)' },
		{ id: 'rig-horse', name: 'Horse' }
	],
	loadedMount: s.loadedMount
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({
	paidBudget: async () => ({ remaining: 0 })
}));

const { settingsTools } = await import('../../src/studio/automation/settingsTools.ts');
const { linkedMount, setPlayRole, playClip, renderMounted } =
	await import('../../src/studio/automation/playTools.ts');
const signal = () => new AbortController().signal;
/** As callTool runs it: the tool's own schema checks the arguments first. */
const call = async (name: string, args: Record<string, unknown> = {}) => {
	assertToolSupported('desktop', name, args);
	return settingsTools[name](args, signal(), 'session-a');
};
const refusal = async (promise: Promise<unknown>) =>
	promise.then(
		() => {
			throw new Error('expected a refusal');
		},
		(error: AgentError) => error
	);

beforeEach(() => {
	vi.stubGlobal('__APP_VERSION__', '1.2.3');
	vi.stubGlobal('localStorage', {});
	vi.stubGlobal('document', {
		querySelector: (selector: string) => (selector.startsWith('dialog') ? s.modal : null)
	});
	vi.stubGlobal('innerWidth', 844);
	vi.stubGlobal('innerHeight', 390);
	vi.stubGlobal('devicePixelRatio', 1);
});
afterEach(() => {
	vi.clearAllMocks();
	vi.unstubAllGlobals();
	s.app.key = '';
	s.app.balanceError = '';
	s.playRoles = {};
	s.jobs = [];
	Object.assign(s.ui, { anim: 'walk', dir: 'south', frame: 0, playing: true, all: true });
	Object.assign(s.ui, { sheet: null });
	s.modal = null;
	s.comparingLook = false;
	s.panelOnly = false;
	Object.assign(s.experience, {
		play: null,
		screen: 'studio',
		mode: 'preview',
		stowed: false,
		sceneZoom: null
	});
});

test('account status never contains the PixelLab key, even when an error names it', async () => {
	s.app.key = KEY;
	s.app.balanceError = `Request with ${KEY} was rejected`;
	s.app.balance = {
		credits: { type: 'usd', usd: 2 },
		subscription: {
			type: 'generations',
			status: 'active',
			plan: 'Tier 2',
			generations: 40,
			total: 100
		}
	};
	const { data } = await call('get_account_status', { refresh: true });
	expect(s.refreshBalance).toHaveBeenCalledOnce();
	const text = JSON.stringify(data);
	expect(text).not.toContain(KEY);
	expect(text).not.toContain(KEY.slice(0, 8));
	expect(data).toMatchObject({
		pixelLab: { connected: true, tier: 2, generations: { remaining: 40, total: 100 } },
		app: { version: '1.2.3', desktop: false }
	});
	expect(nextSteps('get_account_status', {}, data, () => true)).toEqual([]);
	s.app.key = '';
	const offline = await call('get_account_status');
	expect(nextSteps('get_account_status', {}, offline.data, () => true)[0]).toMatchObject({
		tool: 'connect_pixellab'
	});
	expect(
		nextSteps('get_account_status', {}, offline.data, (tool) => tool !== 'connect_pixellab')[0]
	).toMatchObject({ tool: 'open_studio', args: { screen: 'pixellab' } });
});

test('estimate_costs prices a plan with the Cost estimate model and changes nothing', async () => {
	const { data } = await call('estimate_costs', {
		characters: 2,
		moves: 3,
		items: 2,
		bodySize: 96
	});
	const draft = characterDraftWithDefaults(creationDefaults.characters);
	const character = newCharacter(
		{ model: 'v3', body: 96, frame: autoFrame(96), directions: facingOf(draft) },
		{
			moveModel: creationDefaults.moves.model,
			itemDrawing: creationDefaults.moves.itemDrawing,
			itemModel: creationDefaults.items.model,
			stateModel: creationDefaults.states.model
		}
	);
	const expected = characterCost(character, {
		...seedInputs(character),
		characters: 2,
		moves: 3,
		items: 2
	}).toGo;
	expect(expected).toBeGreaterThan(0);
	expect(data).toMatchObject({
		plan: { characters: 2, moves: 3, items: 2, bodySize: 96 },
		generations: { perCharacter: expected, total: expected * 2 }
	});
	expect(s.saveCreation).not.toHaveBeenCalled();
	expect(nextSteps('estimate_costs', {}, data, () => true)[0]).toMatchObject({
		tool: 'request_budget',
		args: { generations: expected * 2 }
	});
});

test('estimate_costs with characterId prices more items on a saved character as the cost sheet does', async () => {
	const { readFile } = await import('node:fs/promises');
	const { loadFixture } = await import('../../src/lib/compose/fixture.ts');
	const projects = await import('../../src/lib/store/project.ts');
	const { characterOf } = await import('../../src/studio/costEstimate.ts');
	const { manifest } = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
	);
	const rec = { id: 'rig-a', origin: 'studio', manifest } as unknown as Awaited<
		ReturnType<typeof projects.listProjects>
	>[number];
	vi.spyOn(projects, 'listProjects').mockResolvedValue([rec]);
	const character = characterOf('rig-a', manifest, {
		moveModel: creationDefaults.moves.model,
		itemDrawing: creationDefaults.moves.itemDrawing,
		itemModel: creationDefaults.items.model,
		stateModel: creationDefaults.states.model
	});
	const seed = seedInputs(character);
	const expected = characterCost(character, { ...seed, items: seed.items + 2, retries: 1 }).toGo;
	const { data } = await call('estimate_costs', { characterId: 'rig-a', items: 2 });
	expect(expected).toBeGreaterThan(0);
	expect(data).toMatchObject({
		plan: { characterId: 'rig-a', added: { items: 2, moves: 0, states: 0 } },
		generations: { total: expected }
	});
	// Adding to a saved character asks for one budget and never suggests a new character.
	expect(nextSteps('estimate_costs', { characterId: 'rig-a' }, data, () => true)).toEqual([
		expect.objectContaining({ tool: 'request_budget', args: { generations: expected } })
	]);
	await expect(call('estimate_costs', { characterId: 'rig-a', model: 'pro' })).rejects.toThrow(
		'leave out model'
	);
	await expect(call('estimate_costs', { characterId: 'rig-gone' })).rejects.toMatchObject({
		code: 'not_found'
	});
});

test('set_preferences refuses keys outside the allowlist and changes nothing', async () => {
	for (const key of [
		'pixellabApiKey',
		'pixellab.key',
		'developer.mode',
		'aiApps.autoApprove',
		'cloud.sync',
		'folders.export'
	]) {
		const error = await refusal(
			call('set_preferences', { values: { 'general.theme': 'light', [key]: 1 } })
		);
		expect(error).toBeInstanceOf(AgentError);
		expect(error.code).toBe('unsupported');
		expect(error.message).toContain(key);
	}
	expect(s.setTheme).not.toHaveBeenCalled();
	const { data } = await call('get_preferences');
	const keys = Object.keys((data as { values: object }).values);
	expect(keys.some((key) => /key|developer|cloud|spending|folder|access/i.test(key))).toBe(false);
});

test('set_preferences applies allowed keys through the Studio setters and checks values', async () => {
	const { data } = await call('set_preferences', {
		values: { 'general.theme': 'light', 'moves.model': 'v3', 'audio.music': 20 }
	});
	expect(s.setTheme).toHaveBeenCalledWith('light');
	expect(s.saveCreation).toHaveBeenCalledWith({}, 'moves', { model: 'v3' });
	expect(s.changeAudio).toHaveBeenCalledWith({ music: 20 });
	expect(data).toMatchObject({ notSaved: [] });
	await expect(call('set_preferences', { values: { 'audio.music': 101 } })).rejects.toThrow(
		'0 to 100'
	);
	await expect(call('set_preferences', { values: { 'mount.legs': 'left' } })).rejects.toThrow(
		'none, far, both'
	);
	s.saveCreation.mockReturnValueOnce(false);
	await expect(call('set_preferences', { values: { 'characters.frameSize': 32 } })).rejects.toThrow(
		'cannot be 32'
	);
	await call('set_preferences', { values: { 'export.playOnce': ['idle'] } });
	expect(s.saveExport.mock.calls).toEqual([
		[{ animation: 'death', playOnce: false }],
		[{ animation: 'idle', playOnce: true }]
	]);
});

test('reset_preferences_or_delete_suggestions resets a section as Settings does, and general also panel auto-hide', async () => {
	const { data } = await call('reset_preferences_or_delete_suggestions', {
		sections: ['general', 'audio']
	});
	expect(s.resetSettings.mock.calls).toEqual([['general'], ['audio']]);
	expect(s.setPanel).toHaveBeenCalledWith({ autoHide: true });
	expect(data).toMatchObject({ reset: ['general', 'audio'], failed: [] });
});

test('set_preferences changes language, panel and tips through the Studio setters', async () => {
	await call('set_preferences', {
		values: {
			'general.language': 'de',
			'general.panelSide': 'left',
			'general.panelAutoHide': false,
			'tips.showAgain': true
		}
	});
	expect(s.selectLanguage).toHaveBeenCalledWith('de');
	expect(s.setPanel.mock.calls).toEqual([[{ side: 'left' }], [{ autoHide: false }]]);
	expect(s.showTipsAgain).toHaveBeenCalledOnce();
	await call('set_preferences', { values: { 'general.language': 'auto' } });
	expect(s.selectLanguage).toHaveBeenLastCalledWith(undefined);
	await expect(call('set_preferences', { values: { 'general.language': 'xx' } })).rejects.toThrow(
		'auto, en, de'
	);
});

test('edit_or_delete_prompt_suggestions edits one list as the Studio editor does', async () => {
	const { data } = await call('edit_or_delete_prompt_suggestions', {
		list: 'move',
		action: 'move',
		id: 'walk',
		position: 0
	});
	expect(s.updateSuggestions).toHaveBeenCalledWith('move', expect.any(Function));
	expect(data).toMatchObject({ list: 'move', suggestions: [{ id: 'walk' }] });
	await expect(
		call('edit_or_delete_prompt_suggestions', {
			list: 'move',
			action: 'move',
			id: 'walk',
			position: 1
		})
	).rejects.toThrow('below 1');
	await expect(
		call('edit_or_delete_prompt_suggestions', { list: 'move', action: 'delete', id: 'run' })
	).rejects.toThrow('No suggestion "run"');
	await call('edit_or_delete_prompt_suggestions', { list: 'move', action: 'restore' });
	expect(s.resetSuggestionLists).toHaveBeenCalledWith(['move']);
	s.updateSuggestions.mockReturnValueOnce(false);
	await expect(
		call('edit_or_delete_prompt_suggestions', { list: 'move', action: 'add', prompt: 'jumping' })
	).rejects.toThrow('could not save');
});

test('open_studio opens only setup screens and takes no credentials', async () => {
	await call('open_studio', { screen: 'pixellab' });
	expect(s.openSettingsAccount).toHaveBeenCalledOnce();
	await call('open_studio', { screen: 'ai-apps' });
	expect(s.openSettings).toHaveBeenCalledWith('ai-apps');
	await call('open_studio', { screen: 'cloud' });
	expect(s.openSettings).toHaveBeenCalledWith('cloud');
	await call('open_studio', { screen: 'project-folder' });
	expect(s.openSettings).toHaveBeenCalledWith('export', 'project-folder');
	const schema = catalog.find((tool) => tool.name === 'open_studio')!.inputSchema;
	expect(Object.keys(schema.properties)).toEqual(['screen']);
});

/** The open character of the set_view tests, each of which opens it. */
const walker = {
	manifest: {
		rig: {
			directions: [{ id: 'south' }, { id: 'east' }],
			animations: [{ id: 'walk', cells: 4, frames: [0, 1, 2, 3].map((cell) => ({ cell })) }]
		}
	}
};

test('set_view shows a frame of the open character in Preview', async () => {
	s.store.project = walker;
	await expect(call('set_view', { characterId: 'rig-b' })).rejects.toThrow('not the open');
	await expect(call('set_view', { characterId: 'rig-a', direction: 'north' })).rejects.toThrow(
		'No direction'
	);
	await call('set_view', { characterId: 'rig-a', clipId: 'walk', direction: 'east', frame: 2 });
	expect(s.showFrame).toHaveBeenCalledWith('walk', 'east', 2);
	// Zoomed to twice the fit within Studio's bounds.
	const { data } = await call('set_view', { characterId: 'rig-a', zoom: 2 });
	expect(data).toMatchObject({ mode: 'preview', allDirections: false, zoom: 2 });
	expect(s.experience.sceneZoom).toBe(4);
	// A Play view takes the starting facing; Preview's choices are refused there.
	await expect(
		call('set_view', { characterId: 'rig-a', mode: 'side', clipId: 'walk' })
	).rejects.toThrow('render_play_sequence');
	const side = await call('set_view', { characterId: 'rig-a', mode: 'side', direction: 'east' });
	expect(s.setMode).toHaveBeenCalledWith('side');
	expect(side.data).toMatchObject({ mode: 'side', direction: 'east' });
	// Without mode the user stays in the view they are in; a Preview choice still returns to Preview.
	s.experience.mode = 'side';
	s.setMode.mockClear();
	const kept = await call('set_view', { characterId: 'rig-a', direction: 'south' });
	expect(kept.data).toMatchObject({ mode: 'side', direction: 'south' });
	expect(s.setMode).not.toHaveBeenCalled();
	await call('set_view', { characterId: 'rig-a', clipId: 'walk' });
	expect(s.setMode).toHaveBeenCalledWith('preview');
	s.experience.mode = 'preview';
	// Studio's Stow toggle: held items show put away, and every answer says whether they are.
	expect(kept.data).toMatchObject({ stowed: false });
	const away = await call('set_view', { characterId: 'rig-a', stowed: true });
	expect(s.setStowed).toHaveBeenCalledExactlyOnceWith(true);
	expect(away.data).toMatchObject({ stowed: true });
	expect(away.data).not.toHaveProperty('stowNotSaved');
	// Stow is a saved preference: a browser that refuses the save still applies it, and the answer says so.
	s.stowSaved = false;
	const unsaved = await call('set_view', { characterId: 'rig-a', stowed: false });
	expect(unsaved.data).toMatchObject({
		stowed: false,
		stowNotSaved: expect.stringContaining('could not save')
	});
	s.stowSaved = true;
});

test('set_view opens View frames for every direction and closes it only for what it cannot show', async () => {
	s.store.project = walker;
	const view = (args: Record<string, unknown> = {}) =>
		call('set_view', { characterId: 'rig-a', ...args });
	// From Play, every direction returns to Preview with the window over it.
	s.experience.mode = 'side';
	const all = await view({ allDirections: true, clipId: 'walk' });
	expect(s.setMode).toHaveBeenLastCalledWith('preview');
	expect(s.ui).toMatchObject({ sheet: 'inspect', all: true });
	expect(all.data).toMatchObject({ mode: 'preview', clipId: 'walk', allDirections: true });
	// It has its own zoom and shows items in the hand, so the stage's are not what the user sees.
	expect(all.data).not.toHaveProperty('zoom');
	expect(all.data).not.toHaveProperty('stowed');

	// The user may have opened it: what it can show changes there, still in every direction.
	for (const kept of [{}, { playing: true }, { clipId: 'walk' }, { frame: 2 }, { stowed: false }]) {
		const { data } = await view(kept);
		expect(s.ui).toMatchObject({ sheet: 'inspect', all: true });
		expect(data).toMatchObject({ allDirections: true });
	}
	// One direction turns the window to it. Its answer has no allDirections, which would close the window sent back.
	const east = await view({ direction: 'east' });
	expect(s.ui).toMatchObject({ sheet: 'inspect', all: false });
	expect(east.data).toMatchObject({ direction: 'east' });
	expect(east.data).not.toHaveProperty('allDirections');
	for (const [closes, shown] of [
		[{ allDirections: false }, { allDirections: false }],
		[{ stowed: true }, { stowed: true, allDirections: false }],
		[{ zoom: null }, { zoom: null, allDirections: false }],
		[{ mode: 'topdown' }, { mode: 'topdown' }]
	]) {
		s.ui.sheet = 'inspect';
		const { data } = await view(closes);
		expect(s.ui.sheet).toBeNull();
		expect(data).toMatchObject(shown);
	}
});

test('set_view refuses every direction before anything changes when View frames cannot show it', async () => {
	s.store.project = walker;
	const every = (args = {}) =>
		call('set_view', { characterId: 'rig-a', allDirections: true, ...args });
	s.ui.all = false;
	s.experience.sceneZoom = 4;
	for (const hidden of [{ zoom: 2 }, { zoom: null }, { stowed: true }])
		await expect(every(hidden)).rejects.toThrow('Leave out zoom and stowed');
	// Only the user can close it: waiting on Activity, the way out of busy work, would never help.
	s.ui.sheet = 'export';
	expect(await refusal(every())).toMatchObject({ code: 'needs_user' });
	expect(s.ui.sheet).toBe('export');
	s.ui.sheet = null;
	s.modal = {};
	expect(await refusal(every())).toMatchObject({ code: 'needs_user' });
	s.modal = null;
	s.comparingLook = true;
	expect(await refusal(every())).toMatchObject({ code: 'needs_user' });
	s.comparingLook = false;
	s.lazy.mockRejectedValueOnce(new Error('Part of PixelDoll could not load.'));
	await expect(every()).rejects.toThrow('could not load');
	expect(s.ui).toMatchObject({ sheet: null, all: false });
	expect(s.experience).toMatchObject({ sceneZoom: 4, stowed: false });
});

test('set_view zooms by the fit of the view it shows, drawn yet or not', async () => {
	s.store.project = walker;
	const view = (args: Record<string, unknown> = {}) =>
		call('set_view', { characterId: 'rig-a', ...args });
	// Side has not drawn, and Top-down last drew in a larger window: neither old fit says what 2 is there now.
	s.experience.zoomFits.topdown = 6;
	for (const mode of ['side', 'topdown']) {
		expect((await view({ mode, zoom: 2 })).data).toMatchObject({ mode, zoom: 2 });
		expect(s.experience.sceneZoom).toBeCloseTo(5);
	}
	s.experience.zoomFits.topdown = 0;
	expect((await view({ mode: 'preview' })).data).toMatchObject({ zoom: 2.5 });
});

test('set_view turns Play and reports the way it faces', async () => {
	s.store.project = walker;
	const view = async (args: Record<string, unknown> = {}) =>
		(await call('set_view', { characterId: 'rig-a', ...args })).data;
	// The character walked east, so Preview's facing is not what Play shows.
	const face = vi.fn((_directions: string[], _scene: object, turn?: string) => turn ?? 'east');
	s.experience.play = { face };
	s.experience.mode = 'topdown';
	expect(await view()).toMatchObject({ mode: 'topdown', direction: 'east' });
	expect(await view({ zoom: 2 })).toMatchObject({ direction: 'east' });
	expect(await view({ direction: 'south' })).toMatchObject({ direction: 'south' });
	expect(face).toHaveBeenLastCalledWith(
		['south', 'east'],
		{ side: false, facing: 'south' },
		'south'
	);
	// A held key keeps its own facing, whatever the call asks for.
	face.mockReturnValue('east');
	expect(await view({ direction: 'south' })).toMatchObject({ direction: 'east' });
	// Preview and View frames show Preview's facing.
	expect(await view({ mode: 'preview' })).toMatchObject({ direction: 'south' });
	s.experience.mode = 'topdown';
	s.ui.sheet = 'inspect';
	expect(await view()).toMatchObject({ direction: 'south' });
});

test('set_view says when a window or another screen hides the view it changed', async () => {
	s.store.project = walker;
	const view = (args: Record<string, unknown> = {}) =>
		call('set_view', { characterId: 'rig-a', ...args });
	expect((await view({ direction: 'east' })).data).not.toHaveProperty('covered');
	// The window is the user's, so it stays open and the view changes behind it.
	s.ui.sheet = 'export';
	expect((await view({ direction: 'south' })).data).toMatchObject({
		direction: 'south',
		covered: expect.stringContaining('until the user closes')
	});
	expect(s.ui.sheet).toBe('export');
	s.ui.sheet = null;
	s.modal = {};
	expect((await view()).data).toHaveProperty('covered');
	s.modal = null;
	// In a very small window the open panel takes the whole stage, but View frames opens over it.
	s.panelOnly = true;
	expect((await view()).data).toHaveProperty('covered');
	expect((await view({ allDirections: true })).data).not.toHaveProperty('covered');
	s.ui.sheet = null;
	s.panelOnly = false;
	// The browser adapter leaves its evidence open for a read, and closes it for a change (bridge.ts).
	vi.stubGlobal('document', {
		querySelector: (selector: string) => (selector === '.agent-evidence:modal' ? {} : null)
	});
	expect((await view()).data).toMatchObject({ covered: expect.stringContaining('earlier call') });
	expect((await view({ direction: 'east' })).data).not.toHaveProperty('covered');
	vi.stubGlobal('document', { querySelector: () => null });
	// Reading the view does not take the user out of Characters or a creation screen.
	s.experience.screen = 'characters';
	expect((await view()).data).toHaveProperty('covered');
	expect(s.customize).not.toHaveBeenCalled();
	await view({ playing: true });
	expect(s.customize).toHaveBeenCalledOnce();
});

test('set_view with only characterId reads a view that its values bring back', async () => {
	s.store.project = walker;
	const view = async (args: Record<string, unknown> = {}) =>
		(await call('set_view', { characterId: 'rig-a', ...args })).data as Record<string, unknown>;
	// Paused on a frame, at a chosen zoom.
	Object.assign(s.ui, { anim: 'walk', dir: 'south', frame: 2, playing: false, all: false });
	s.experience.sceneZoom = 3;
	const paused = await view();
	expect(paused).toEqual({
		characterId: 'rig-a',
		mode: 'preview',
		direction: 'south',
		clipId: 'walk',
		playing: false,
		frame: 2,
		allDirections: false,
		stowed: false,
		zoom: 1.5
	});
	await view({ direction: 'east', playing: true, stowed: true, zoom: null });
	await view(paused);
	expect(s.showFrame).toHaveBeenLastCalledWith('walk', 'south', 2);
	expect(s.experience).toMatchObject({ stowed: false, sceneZoom: 3 });
	// Fitted, playing, in Play: zoom null and the mode come back too.
	s.experience.sceneZoom = null;
	s.experience.mode = 'topdown';
	const play = await view();
	await view({ clipId: 'walk', zoom: 2 });
	expect(await view(play)).toEqual(play);
	expect(s.experience).toMatchObject({ mode: 'topdown', sceneZoom: null });
	// So does the stage after View frames, and View frames itself, which a shortcut also opens over Play.
	await view({ allDirections: true });
	expect(await view(play)).toEqual(play);
	s.ui.sheet = 'inspect';
	s.ui.all = true;
	const frames = await view();
	await view({ mode: 'side' });
	expect(await view(frames)).toMatchObject(frames);
	expect(s.ui).toMatchObject({ sheet: 'inspect', all: true });
});

test('get_problem_report lists the problems Studio showed a Report button for', async () => {
	s.recentProblems = [{ id: 'p-1', at: 0, problem: {} }];
	const { data } = await call('get_problem_report');
	expect(data).toMatchObject({
		issueUrl: expect.stringContaining('/issues/new?template=problem-report.yml'),
		recent: [{ problemId: 'p-1', title: 't' }]
	});
	expect((await call('get_problem_report', { problemId: 'p-1' })).data).toMatchObject({
		text: expect.stringContaining('p')
	});
	await expect(call('get_problem_report', { problemId: 'p-2' })).rejects.toThrow(
		'No recent problem'
	);
	s.recentProblems = [];
});

test('get_problem_report needs a failed request', async () => {
	s.jobs = [{ id: 'job-1', activityScope: 'paid:a', state: 'done' }];
	await expect(call('get_problem_report', { activityId: 'paid:a' })).rejects.toThrow(
		'No failed PixelLab request'
	);
	s.jobs = [{ id: 'job-1', activityScope: 'paid:a', state: 'failed' }];
	const { data } = await call('get_problem_report', { activityId: 'paid:a' });
	expect(data).toMatchObject({
		text: expect.stringContaining('p'),
		canInclude: ['prompt', 'error'],
		note: expect.stringContaining('Only if the user asks')
	});
	// Private details only when asked for, and the note then says they become public.
	const shared = await call('get_problem_report', { activityId: 'paid:a', include: ['prompt'] });
	expect(shared.data).toMatchObject({
		text: expect.stringContaining('d prompt'),
		note: expect.stringContaining('become public')
	});
	// A detail the report does not offer, or include without a report, is refused rather than claimed.
	await expect(
		call('get_problem_report', { activityId: 'paid:a', include: ['settings'] })
	).rejects.toThrow('canInclude: prompt, error');
	await expect(call('get_problem_report', { include: ['prompt'] })).rejects.toThrow(
		'include needs problemId or activityId'
	);
});

const project = {
	manifest: { rig: { animations: [{ id: 'walk' }, { id: 'sit' }] } }
} as never;
beforeEach(() => {
	s.play = {};
	s.savePlay
		.mockReset()
		.mockImplementation(async (id, change) => (s.play[id] = playChoices(change(s.play[id] ?? {}))));
});

test('set_play_role sets the Riding pose, layering and mount, and reads them with no change', async () => {
	await expect(setPlayRole('rig-a', project, { role: 'walk' })).rejects.toThrow('together');
	await expect(setPlayRole('rig-a', project, { ridingPose: 'jump' })).rejects.toThrow(
		'No Riding pose'
	);
	await expect(setPlayRole('rig-a', project, { ridingPose: 'walk' })).rejects.toThrow('north');
	await expect(setPlayRole('rig-a', project, { mount: 'rig-gone' })).rejects.toThrow(
		'list_characters'
	);
	const read = await setPlayRole('rig-a', project, {});
	expect(read).toMatchObject({
		ridingPoseChoices: ['sit'],
		walkWhileAttacking: true,
		waist: 0,
		mount: 'fixture:griffin'
	});
	expect(s.savePlay).not.toHaveBeenCalled();
	expect(s.saveMountLink).not.toHaveBeenCalled();
	await setPlayRole('rig-a', project, { ridingPose: 'sit', waist: -2, mount: 'rig-horse' });
	expect(s.saveMountLink).toHaveBeenCalledWith('rig-a', { character: 'rig-horse' });
	expect(s.play).toEqual({ 'rig-a': { ridingPose: 'sit', layering: { on: true, waist: -2 } } });
	// An empty mount names the Griffin outright, so the Griffin demo (bundled with no mount) can ride it too;
	// saveMountLink stores the default as no link (mount-link.ts storedMount). Either shows the mount.
	for (const mount of ['', 'fixture:griffin']) {
		s.setShowMount.mockClear();
		expect(await setPlayRole('rig-a', project, { mount })).toMatchObject({
			mount: 'fixture:griffin'
		});
		expect(s.saveMountLink).toHaveBeenLastCalledWith('rig-a', { character: 'fixture:griffin' });
		expect(s.setShowMount).toHaveBeenCalledWith(true);
	}
	// none rides nothing, never read as a character from the list.
	s.setShowMount.mockClear();
	expect(await setPlayRole('rig-a', project, { mount: 'none' })).toMatchObject({ mount: 'none' });
	// It leaves the shared Show mount choice, which shows every other character mounted, alone.
	expect(s.setShowMount).not.toHaveBeenCalled();
	expect(s.saveMountLink).toHaveBeenLastCalledWith('rig-a', { character: 'none' });
	// With no mount there is no mount Fly clip to choose, and nothing is saved.
	s.saveMountLink.mockClear();
	s.loadedMount.mockResolvedValueOnce({ kind: 'none' });
	await expect(setPlayRole('rig-a', project, { mount: 'none', mountFly: 'walk' })).rejects.toThrow(
		'rides no mount'
	);
	expect(s.saveMountLink).not.toHaveBeenCalled();
	expect(
		nextSteps('set_play_role', { characterId: 'rig-a', role: 'attack' }, read, () => true)[0]
	).toMatchObject({ tool: 'render_frames', args: { characterId: 'rig-a', playRole: 'attack' } });
});

test('a linked mount that is gone or unreadable says so instead of looking rideable', async () => {
	const linking = (character: string) =>
		({ manifest: { rig: { animations: [], mount: { character } } } }) as never;
	s.loadedMount.mockResolvedValueOnce({ kind: 'missing' });
	expect(await linkedMount(linking('rig-gone'))).toEqual({
		mount: 'rig-gone',
		mountFly: null,
		mountAttack: null,
		mountProblem: expect.stringContaining('list_trash')
	});
	s.loadedMount.mockResolvedValueOnce({ kind: 'unreadable' });
	expect(await linkedMount(linking('rig-horse'))).toMatchObject({
		mount: 'rig-horse',
		mountProblem: expect.stringContaining('could not be read')
	});
	s.loadedMount.mockResolvedValueOnce({ kind: 'none' });
	expect(await linkedMount(linking('none'))).toEqual({
		mount: 'none',
		mountFly: null,
		mountAttack: null
	});
});

test('set_play_role changes nothing when refused, and reports a Show mount the browser did not save', async () => {
	const all = { role: 'walk', clipId: 'walk', ridingPose: 'sit', waist: -2, mount: 'rig-horse' };
	const writes = [s.savePlay, s.setShowMount];
	for (const write of [s.saveMountLink, s.setShowMount]) write.mockClear();
	for (const wrong of [{ clipId: 'gone' }, { ridingPose: 'walk' }, { mount: 'rig-gone' }])
		await expect(setPlayRole('rig-a', project, { ...all, ...wrong })).rejects.toThrow();
	expect(s.saveMountLink).not.toHaveBeenCalled();
	s.saveMountLink.mockRejectedValueOnce(new Error('changed in another tab'));
	await expect(setPlayRole('rig-a', project, all)).rejects.toThrow('another tab');
	for (const write of writes) expect(write).not.toHaveBeenCalled();

	s.setShowMount.mockReturnValueOnce(false);
	expect(await setPlayRole('rig-a', project, all)).toMatchObject({
		saved: false,
		mount: 'rig-horse'
	});
	expect(s.play['rig-a']).toEqual({
		roles: { walk: 'walk' },
		ridingPose: 'sit',
		layering: { on: true, waist: -2 }
	});
	// A failed save of the character is an error, never a choice reported as made.
	s.savePlay.mockRejectedValueOnce(new Error('storage is full'));
	await expect(setPlayRole('rig-a', project, all)).rejects.toThrow('storage is full');
	expect(await setPlayRole('rig-a', project, all)).toMatchObject({ saved: true, warning: null });
});

test('set_play_role chooses the Fly clip a character uses as a mount, its own or its mount’s', async () => {
	const winged = {
		manifest: {
			name: 'Bat',
			rig: { animations: [{ id: 'default' }, { id: 'walk' }, { id: 'flap' }, { id: 'hover' }] }
		}
	} as never;
	// Its own Fly choice: a clip, Standing too, "-" for no flight, or empty for Automatic (which flies with "flap").
	for (const [clipId, onFoot] of [
		['flap', 'flap'],
		['default', 'default'],
		['-', null],
		['', 'flap']
	] as const) {
		expect(await setPlayRole('rig-a', winged, { role: 'fly', clipId })).toMatchObject({
			role: 'fly',
			candidates: [],
			fly: { automatic: 'flap', onFoot, canFly: clipId !== '-' }
		});
		expect(s.play['rig-a']).toEqual(clipId ? { roles: { fly: clipId } } : undefined);
	}
	await expect(setPlayRole('rig-a', winged, { role: 'fly', clipId: 'gone' })).rejects.toThrow(
		'"-" for no flight'
	);
	// Without flight art it still flies on foot, but never as a mount.
	expect(
		await setPlayRole(
			'rig-a',
			{
				manifest: { name: 'Hare', rig: { animations: [{ id: 'default' }, { id: 'walk' }] } }
			} as never,
			{}
		)
	).toMatchObject({ fly: { automatic: null, onFoot: 'default', canFly: false } });
	// The next step shows it flying, or reads back that it does not.
	const next = (clipId: string) =>
		nextSteps('set_play_role', { characterId: 'rig-a', role: 'fly', clipId }, {}, () => true)[0];
	expect(next('-')).toMatchObject({
		tool: 'inspect_character',
		args: { characterId: 'rig-a', section: 'playRoles' }
	});
	expect(next('flap')).toMatchObject({
		tool: 'render_play_sequence',
		args: { characterId: 'rig-a', steps: [{ action: 'idle', flying: true }] }
	});
	expect(
		nextSteps('set_play_role', { characterId: 'rig-a', mountFly: '-' }, {}, () => true)[0]
	).toMatchObject({ tool: 'render_frames', args: { characterId: 'rig-a', mounted: true } });
	// A character set to ride no mount is shown on foot: render_frames refuses mounted for it.
	for (const input of [{ mount: 'none' }, { ridingPose: 'sit' }] as Record<string, string>[]) {
		const step = nextSteps(
			'set_play_role',
			{ characterId: 'rig-a', ...input },
			{ mount: 'none' },
			() => true
		)[0];
		expect(step).toMatchObject({ tool: 'render_frames', args: { characterId: 'rig-a' } });
		expect(step.args).not.toHaveProperty('mounted');
	}
	// A call that sets something else does not wait for the mount, so it reports no mountFly.
	s.loadedMount.mockClear();
	expect(await setPlayRole('rig-a', project, { waist: 1 })).not.toHaveProperty('mountFly');
	expect(s.loadedMount).not.toHaveBeenCalled();
	// mountFly is checked against the mount's own clips and saved under the mount's id.
	await expect(setPlayRole('rig-a', project, { mountFly: 'flap' })).rejects.toThrow(
		'cannot be read'
	);
	s.loadedMount.mockResolvedValue({
		kind: 'character',
		mount: { id: 'rig-horse', name: 'Bat', project: winged, items: {} }
	});
	// A refused mountFly leaves a mount change in the same call unsaved.
	s.saveMountLink.mockClear();
	await expect(
		setPlayRole('rig-a', project, { mount: 'rig-horse', mountFly: 'gone' })
	).rejects.toThrow('mountFly');
	expect(s.saveMountLink).not.toHaveBeenCalled();
	expect(await setPlayRole('rig-a', project, { mountFly: '-' })).toMatchObject({
		mountFly: { automatic: 'flap', canFly: true }
	});
	expect(s.play['rig-horse']).toEqual({ roles: { fly: '-' } });
	// Riding itself, its own Fly choice and its mount's are one: a call gives only one.
	await expect(
		setPlayRole('rig-horse', winged, { role: 'fly', clipId: 'flap', mountFly: '-' })
	).rejects.toThrow('rides itself');
	expect(await setPlayRole('rig-horse', winged, { mountFly: 'flap' })).toMatchObject({
		fly: { clipId: 'flap' }
	});
	s.loadedMount.mockResolvedValue({ kind: 'loading' });
});

test('set_play_role lets the mount attack only when it has an Attack of its own', async () => {
	const mount = (...ids: string[]): MountResolution => ({
		kind: 'character',
		mount: {
			id: 'rig-horse',
			name: 'Horse',
			project: { manifest: { name: 'Horse', rig: { animations: ids.map((id) => ({ id })) } } },
			items: {}
		} as never
	});
	expect(await setPlayRole('rig-a', project, {})).toMatchObject({ attackWith: 'rider' });
	// Refused with nothing saved: no mount, one that cannot be read, or one with only a walk to swing with.
	for (const [source, reason] of [
		[{ kind: 'none' }, 'rides no mount'],
		[{ kind: 'loading' }, 'cannot be read'],
		[mount('default', 'walk'), 'no Attack of its own']
	] as [MountResolution, string][]) {
		s.loadedMount.mockResolvedValueOnce(source);
		await expect(
			setPlayRole('rig-a', project, { mount: 'rig-horse', attackWith: 'mount' })
		).rejects.toThrow(reason);
	}
	expect(s.savePlay).not.toHaveBeenCalled();
	expect(s.saveMountLink).not.toHaveBeenCalled();
	s.loadedMount.mockResolvedValueOnce(mount('default', 'walk', 'kick'));
	const chosen = await setPlayRole('rig-a', project, { attackWith: 'mount' });
	expect(chosen).toMatchObject({ attackWith: 'mount', mountAttack: 'kick', saved: true });
	expect(
		nextSteps('set_play_role', { characterId: 'rig-a', attackWith: 'mount' }, chosen, () => true)[0]
	).toMatchObject({
		tool: 'render_play_sequence',
		args: { mounted: true, steps: [{ action: 'attack' }] }
	});
	// Handing it back to the rider never waits for the mount.
	s.loadedMount.mockClear();
	expect(await setPlayRole('rig-a', project, { attackWith: 'rider' })).toMatchObject({
		attackWith: 'rider'
	});
	expect(s.loadedMount).not.toHaveBeenCalled();
});

test('set_play_role checks attackWith against the Attack chosen in the same call, and says when the rider attacks instead', async () => {
	const animations = [{ id: 'default' }, { id: 'walk' }];
	const manifest = {
		name: 'Self',
		rig: { animations },
		play: undefined as PlayChoices | undefined
	};
	const itself = { manifest } as never;
	const source = (roles?: LiveRoleChoices): MountResolution => ({
		kind: 'character',
		mount: { id: 'rig-self', name: 'Self', project: itself, items: {}, roles }
	});
	// Riding itself, the Attack it is given is its mount's too.
	s.loadedMount.mockResolvedValueOnce(source()).mockResolvedValueOnce(source({ attack: 'walk' }));
	const chosen = await setPlayRole('rig-self', itself, {
		role: 'attack',
		clipId: 'walk',
		attackWith: 'mount'
	});
	expect(chosen).toMatchObject({ attackWith: 'mount', mountAttack: 'walk' });
	expect(s.play['rig-self']).toEqual({ roles: { attack: 'walk' }, mountAttacks: true });
	// So is clearing the only one it has.
	s.savePlay.mockClear();
	s.loadedMount.mockResolvedValueOnce(source({ attack: 'walk' }));
	await expect(
		setPlayRole('rig-self', itself, { role: 'attack', clipId: '', attackWith: 'mount' })
	).rejects.toThrow('no Attack of its own');
	expect(s.savePlay).not.toHaveBeenCalled();

	// The saved choice stays Mount while this mount has no Attack to use: a read names who attacks and why.
	manifest.play = { mountAttacks: true };
	for (const [resolved, why] of [
		[source(), 'no Attack of its own'],
		[{ kind: 'none' }, 'rides no mount'],
		[{ kind: 'missing' }, 'no longer available'],
		[{ kind: 'unreadable' }, 'could not be read']
	] as [MountResolution, string][]) {
		s.loadedMount.mockResolvedValueOnce(resolved);
		expect(await setPlayRole('rig-self', itself, {})).toMatchObject({
			attackWith: 'mount',
			attackWithNote: expect.stringContaining(why)
		});
	}
	animations.push({ id: 'kick' });
	s.loadedMount.mockResolvedValueOnce(source());
	expect(await setPlayRole('rig-self', itself, {})).not.toHaveProperty('attackWithNote');
});

test('set_play_role takes the free breath for idle alone, and only where Standing holds one pose', async () => {
	const standing = { id: 'default', frames: [{ cell: 0, ms: 100 }] };
	const still = { manifest: { rig: { animations: [standing] } } } as never;
	await setPlayRole('rig-a', still, { role: 'idle', clipId: 'default~breathing' });
	expect(s.play['rig-a']).toEqual({ roles: { idle: 'default~breathing' } });
	for (const [on, role] of [
		[still, 'walk'],
		[project, 'idle']
	] as const)
		await expect(setPlayRole('rig-a', on, { role, clipId: 'default~breathing' })).rejects.toThrow(
			'is for role idle'
		);
});

test('playClip shows the clip each facing plays and names one made from another clip', async () => {
	s.playRoles = {
		attack: [
			{ clip: 'slash', directions: ['south'] },
			{ clip: 'walk~attack', directions: ['south', 'east'] }
		]
	};
	const own = await playClip(project, 'attack', ['south', 'east']);
	expect(own).toMatchObject({ clip: 'slash', dirs: ['south'] });
	expect(own.facts).toMatchObject({ byDirection: { south: 'slash', east: 'walk' } });
	await expect(playClip(project, 'jump', ['south'])).rejects.toThrow('holds its pose');
});

test('playClip breathes a stowed weapon with the body, as Play and exports do', async () => {
	const { readFile } = await import('node:fs/promises');
	const { loadFixture } = await import('../../src/lib/compose/fixture.ts');
	const fixture = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
	);
	const { items } = fixture.manifest;
	// Drawn over the shoulders, where the breath moves it.
	const drawn = structuredClone(items.find(({ id }) => id === 'cape_red')!.layers[0]);
	items.find(({ id }) => id === 'sword_steel')!.stow = {
		target: 'back',
		layer: { ...drawn, cells: { default: { south: drawn.cells!.default.south } } },
		provenance: []
	};
	s.playRoles = { idle: [{ clip: 'default~breathing', directions: ['south'] }] };
	const { project: shown, clip } = await playClip(fixture, 'idle', ['south'], true);
	const look = shown.manifest.items.find(({ stowed }) => stowed)!;
	expect(look.variantOf).toBe('sword_steel');
	expect(new Set(look.layers[0].cells![clip].south).size).toBeGreaterThan(1);
});

test('render_frames mounted shows each facing on its mount', async () => {
	const { readFile } = await import('node:fs/promises');
	const { loadFixture } = await import('../../src/lib/compose/fixture.ts');
	const fixture = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
	);
	const outfit = { body: fixture.manifest.rig.baseItem };
	const { setMountResolver } = await import('../../src/studio/experience/mountSource.ts');
	// A linked mount has to finish loading first: the drawing reads it synchronously.
	let source: MountResolution = { kind: 'loading' };
	setMountResolver(
		() => source,
		() => 0
	);
	s.loadedMount.mockImplementationOnce(async () => {
		await new Promise((resolve) => setTimeout(resolve, 5));
		source = {
			kind: 'character',
			mount: { id: 'rig-horse', name: 'Horse', project: fixture, items: outfit }
		};
		return source;
	});
	const { data, images } = await renderMounted('fixture:s2', fixture, outfit, ['south', 'east'], 2);
	expect(s.loadedMount).toHaveBeenCalledWith(fixture);
	expect(data).toMatchObject({
		mounted: [
			{ direction: 'south', clipId: expect.any(String) },
			{ direction: 'east', clipId: expect.any(String) }
		],
		legs: 'far'
	});
	expect(images).toHaveLength(1);
	expect(images[0].page.rows[0].cells.every((cell) => cell.covered)).toBe(true);
	expect(data).not.toHaveProperty('stowed');
	// With Stow, the rider keeps the seat and the sheet says held items are put away.
	s.loadedMount.mockResolvedValueOnce(source);
	const away = await renderMounted('fixture:s2', fixture, outfit, ['south'], 2, undefined, true);
	expect(away.data).toMatchObject({ stowed: true, mounted: [{ direction: 'south' }] });
	expect(away.images[0].label).toContain('(stowed)');
});
