// Account status, cost planning, preferences, setup screens, Preview and problem reports for AI apps. Every tool is free. Preferences
// are a fixed allowlist of the Studio settings an agent may change: never the PixelLab key, AI app access, spending,
// folders, Cloud Sync or Developer mode, so an agent cannot widen its own authority. They live outside Studio history:
// set them back or reset them with set_preferences reset.
import { flushSync } from 'svelte';
import { get as readStore } from 'svelte/store';
import { getLocales } from 'whisper-i18n/svelte';
import { languagePreference, selectLanguage } from '../../lib/i18n.ts';
import { repository } from '../../lib/repository.ts';
import { ISSUE_TEMPLATE } from '../../lib/report/report.ts';
import { app, refreshBalance } from '../../lib/app.svelte.ts';
import { lazy } from '../../lib/lazy.ts';
import { accountTier, approxUsd, paysWithCredits } from '../../lib/pixellab/plans.ts';
import { queue } from '../../lib/pixellab/queue.ts';
import { pwa } from '../../lib/pwa.ts';
import { isDesktop } from '../../lib/renderer.ts';
import { EXPORT_ENGINES } from '../../lib/store/manifest.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';
import {
	readExportSettings,
	saveExportSetting,
	type ExportSettingChange,
	type ExportSettings
} from '../../lib/store/export-settings.ts';
import { workspaceCopy } from '../../lib/store/workspace-mode.ts';
import { audioPreferences, changeAudioPreferences } from '../audio.svelte.ts';
import type { AudioPreferences } from '../audioPreferences.ts';
import { autoFrame, facingOf, setPreset, type CharacterModel } from '../characterConfig.ts';
import { characterCost, characterOf, newCharacter, seedInputs } from '../costEstimate.ts';
import { listProjects } from '../../lib/store/project.ts';
import {
	characterDraftWithDefaults,
	saveCreationSettings,
	type CreationSection,
	type CreationSettings
} from '../creationSettings.ts';
import {
	costDefaults,
	currentCreationSettings,
	noteCreationSettings,
	noteExportSettings
} from '../settingsDefaults.svelte.ts';
import { resetSettings, type ResetScope } from '../resetSettings.ts';
import { promptSuggestionDefaults, type SuggestionListKey } from '../promptSuggestionDefaults.ts';
import {
	addSuggestion,
	deleteSuggestion,
	editSuggestion,
	moveSuggestion
} from '../promptSuggestions.ts';
import {
	defaultSuggestions,
	promptSuggestions,
	resetAllSuggestions,
	resetSuggestionLists,
	updateSuggestions
} from '../promptSuggestions.svelte.ts';
import { panelSettings, setPanelSettings } from '../experience/panelSettings.svelte.ts';
import { activeItemVariationComparison } from '../itemVariations.svelte.ts';
import { showTipsAgain, tipsEnabled } from '../tips/tips.svelte.ts';
import { applyRiderPose, setStowed } from '../mountPreview.ts';
import { openSettings, openSettingsAccount } from '../settingsNavigation.svelte.ts';
import { jobProblem, linkDetailIds, problemReport } from '../report.svelte.ts';
import type { PrivateDetailId } from '../../lib/report/private.ts';
import { recentProblems } from '../shownProblems.ts';
import { reportText, reportUrl } from '../../lib/report/report.ts';
import { doc, isDemo, refreshShared, setTheme, showFrame, store, ui } from '../state.svelte.ts';
import {
	demoItemsShown,
	setDemoItemsShown,
	setSharedItemsHiddenForAll,
	setSharedItemsHiddenForCharacter,
	sharedItemsHiddenForAll,
	sharedItemsHiddenForCharacter
} from '../wardrobeVisibility.svelte.ts';
import type { MountLegMode } from '../experience/mountLegs.ts';
import { setFlying, setMountLegs, setShowMount } from '../experience/riderPose.ts';
import {
	customize,
	experience,
	experienceLayout,
	setMode,
	sharedZoom,
	type WorldMode
} from '../experience/state.svelte.ts';
import { stageFit } from '../experience/zoom.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	notOpenCharacter,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';

// ---------- preferences ----------

type Value = Json;
interface Preference {
	read(): Value | Promise<Value>;
	/** False when the browser could not save it. */
	write(value: Value): boolean | Promise<boolean>;
}

const oneOf = (key: string, value: Value, choices: readonly (string | number)[]) => {
	if (!choices.includes(value as string | number))
		throw new AgentError(`${key} must be one of: ${choices.join(', ')}.`);
	return value;
};
const flag = (key: string, value: Value) => {
	if (typeof value !== 'boolean') throw new AgentError(`${key} must be true or false.`);
	return value;
};

function creation<Section extends CreationSection>(section: Section, field: string): Preference {
	return {
		read: () =>
			(currentCreationSettings(section).values as unknown as Record<string, Value>)[field],
		write(value) {
			// The Studio's own check of the whole section, so a body and frame that do not fit together are refused.
			if (
				!saveCreationSettings(localStorage, section, {
					[field]: value
				} as Partial<CreationSettings[Section]>)
			)
				throw new AgentError(
					`${section}.${field} cannot be ${JSON.stringify(value)} with the other ${section} settings. get_preferences shows them.`
				);
			noteCreationSettings();
			return true;
		}
	};
}

async function exportSetting(change: ExportSettingChange) {
	noteExportSettings(await saveExportSetting(change));
	return true;
}
const exported = (key: string, field: Exclude<keyof ExportSettings, 'playOnce'>): Preference => ({
	read: async () => (await readExportSettings())[field] ?? false,
	write: (value) =>
		exportSetting({
			[field]: field === 'engine' ? oneOf(key, value, EXPORT_ENGINES) : flag(key, value)
		} as ExportSettingChange)
});

const audio = (key: string, field: keyof AudioPreferences): Preference => ({
	read: () => audioPreferences()[field],
	write(value) {
		if (typeof audioPreferences()[field] === 'boolean') flag(key, value);
		else if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 100)
			throw new AgentError(`${key} must be a whole number from 0 to 100.`);
		return changeAudioPreferences({ [field]: value });
	}
});

function openCharacterId() {
	if (!doc.id) throw new AgentError('No character is open.', 'not_ready');
	return doc.id;
}

/** Every key an agent may read or change. */
const PREFERENCES: Record<string, Preference> = {
	'characters.model': creation('characters', 'model'),
	'characters.bodySize': creation('characters', 'body'),
	'characters.frameSize': creation('characters', 'frame'),
	'characters.directions': creation('characters', 'directions'),
	'characters.clothing': creation('characters', 'clothing'),
	'moves.model': creation('moves', 'model'),
	'moves.frames': creation('moves', 'frames'),
	'moves.itemDrawing': creation('moves', 'itemDrawing'),
	'states.model': creation('states', 'model'),
	'items.model': creation('items', 'model'),
	'export.engine': exported('export.engine', 'engine'),
	'export.dressedCharacterSheets': exported(
		'export.dressedCharacterSheets',
		'dressedCharacterSheets'
	),
	'export.directionStrips': exported('export.directionStrips', 'directionStrips'),
	'export.mirroredFrames': exported('export.mirroredFrames', 'mirroredFrames'),
	'export.actionLayers': exported('export.actionLayers', 'actionLayers'),
	'export.playOnce': {
		read: async () => (await readExportSettings()).playOnce,
		async write(value) {
			if (!Array.isArray(value) || value.some((name) => typeof name !== 'string'))
				throw new AgentError('export.playOnce must be a list of move export names.');
			const wanted = new Set(value as string[]);
			const { playOnce } = await readExportSettings();
			for (const animation of new Set([...playOnce, ...wanted]))
				if (playOnce.includes(animation) !== wanted.has(animation))
					await exportSetting({ animation, playOnce: wanted.has(animation) });
			return true;
		}
	},
	'wardrobe.hideShared': {
		read: sharedItemsHiddenForAll,
		write: (value) => setSharedItemsHiddenForAll(flag('wardrobe.hideShared', value))
	},
	'wardrobe.hideSharedHere': {
		read: () => (doc.id ? sharedItemsHiddenForCharacter(doc.id) : null),
		write: (value) =>
			setSharedItemsHiddenForCharacter(openCharacterId(), flag('wardrobe.hideSharedHere', value))
	},
	'wardrobe.showDemoItems': {
		read: demoItemsShown,
		async write(value) {
			const saved = setDemoItemsShown(flag('wardrobe.showDemoItems', value));
			if (store.project && !isDemo()) await refreshShared();
			return saved;
		}
	},
	'mount.show': {
		read: () => experience.mountShown,
		write(value) {
			const saved = setShowMount(flag('mount.show', value));
			applyRiderPose();
			return saved;
		}
	},
	'mount.legs': {
		read: () => experience.mountLegs,
		write: (value) =>
			setMountLegs(oneOf('mount.legs', value, ['none', 'far', 'both']) as MountLegMode)
	},
	'mount.flying': {
		read: () => experience.flying,
		write: (value) => setFlying(flag('mount.flying', value))
	},
	'general.theme': {
		read: () => ui.theme,
		write: (value) => setTheme(oneOf('general.theme', value, ['dark', 'light']) as 'dark')
	},
	'general.language': {
		// auto follows the browser's language, as Studio's Automatic choice does.
		read: () => readStore(languagePreference) ?? 'auto',
		write: (value) => {
			const id = oneOf('general.language', value, ['auto', ...getLocales()]) as string;
			return selectLanguage(id === 'auto' ? undefined : id);
		}
	},
	'general.panelSide': {
		read: () => panelSettings.side,
		write: (value) =>
			setPanelSettings({
				side: oneOf('general.panelSide', value, ['left', 'right']) as 'left'
			})
	},
	'general.panelAutoHide': {
		read: () => panelSettings.autoHide,
		write: (value) => setPanelSettings({ autoHide: flag('general.panelAutoHide', value) })
	},
	'audio.muted': audio('audio.muted', 'muted'),
	'audio.musicMuted': audio('audio.musicMuted', 'musicMuted'),
	'audio.music': audio('audio.music', 'music'),
	'audio.effectsMuted': audio('audio.effectsMuted', 'effectsMuted'),
	'audio.effects': audio('audio.effects', 'effects')
};

const SUGGESTION_LISTS = Object.keys(promptSuggestionDefaults) as SuggestionListKey[];

const suggestionsOf = (list: SuggestionListKey) =>
	promptSuggestions(list).map(({ id, title, prompt }) => ({ id, title, prompt }));

/** One suggestion the agent named, from the list as Studio shows it. */
function suggestionIn(list: SuggestionListKey, id: unknown) {
	if (typeof id !== 'string' || !promptSuggestions(list).some((entry) => entry.id === id))
		throw new AgentError(
			`No suggestion "${String(id)}" in ${list}. get_preferences promptSuggestions lists them.`,
			'not_found'
		);
	return id;
}

const text = (value: unknown, max: number) =>
	typeof value === 'string' ? value.slice(0, max) : '';

/** Actions set_preferences runs instead of storing a value. */
const ACTIONS: Record<string, (value: Value) => boolean> = {
	'tips.showAgain'(value) {
		if (value !== true) throw new AgentError('tips.showAgain takes true.');
		if (!tipsEnabled) throw new AgentError('A workspace copy shows no tips.', 'unsupported');
		showTipsAgain();
		return true;
	}
};

function writable() {
	if (workspaceCopy)
		throw new AgentError('This is a workspace copy: its settings are not saved.', 'unsupported');
}

async function readPreferences(keys: string[]) {
	const values: Record<string, Value> = {};
	const unreadable: Record<string, string> = {};
	for (const key of keys)
		try {
			values[key] = await PREFERENCES[key].read();
		} catch (error) {
			unreadable[key] = error instanceof Error ? error.message : String(error);
		}
	return { values, ...(Object.keys(unreadable).length && { unreadable }) };
}

// ---------- account and cost ----------

async function desktopAccess(): Promise<Json> {
	const [{ spendingStatus }, { agentFolderStatus }, { zipFolderStatus }] = await Promise.all([
		import('../../desktop/spending.ts'),
		import('../../desktop/agentFolder.ts'),
		import('../../desktop/agentExport.ts')
	]);
	const [spending, intake, exports, backups] = await Promise.allSettled([
		spendingStatus(),
		agentFolderStatus(),
		zipFolderStatus('export'),
		zipFolderStatus('backup')
	]);
	// Only whether access is granted: never folder names or paths.
	const folder = (result: PromiseSettledResult<{ ready: boolean } | null>) =>
		result.status === 'fulfilled' ? !!result.value?.ready : null;
	return {
		autoApprove:
			spending.status === 'fulfilled'
				? {
						on: spending.value.enabled,
						dailyLimit: spending.value.limit,
						usedToday: spending.value.usedToday
					}
				: null,
		intakeFolder: folder(intake),
		exportFolder: folder(exports),
		backupFolder: folder(backups),
		note: 'null: PixelDoll could not read it. Only the user changes these, in Settings > AI apps.'
	};
}

/** Whatever a PixelLab error says, the key never leaves in it. */
const withoutKey = (text: string) => (app.key ? text.split(app.key).join('[key]') : text);

/** Whether a window over the stage and View frames hides them, an enlarged frame included. One still loading has no
 *  dialog yet. The browser adapter's own evidence is not the user's, and a change closes it (bridge.ts). */
const viewCovered = () =>
	(!!ui.sheet && ui.sheet !== 'inspect') ||
	ui.settingsOverlay ||
	ui.releaseOverlay ||
	!!document.querySelector('dialog:modal:not(.inspection-sheet, .agent-evidence)');

/** The scale that fits the view on the stage. Its layout says so before it draws, in a hidden window too; another
 *  screen keeps the last one drawn. */
const viewFit = () =>
	experience.screen === 'studio'
		? stageFit(
				experienceLayout(innerWidth, innerHeight),
				experience.mode !== 'preview',
				devicePixelRatio
			)
		: experience.zoomFits[experience.mode] || experience.zoomFits.studio;

export const settingsTools: Record<string, ToolHandler> = {
	async get_account_status(args, signal, session) {
		await ready(signal);
		if (args.refresh === true) await refreshBalance();
		checkAbort(signal);
		const balance = app.balance;
		const connected = !!app.key && !app.keyRejected;
		const { paidBudget } = await import('./paid/index.ts');
		return {
			data: {
				pixelLab: {
					connected,
					keyRejected: app.keyRejected,
					tier: accountTier(balance),
					plan: balance?.subscription?.plan ?? null,
					generations: balance?.subscription
						? {
								remaining: balance.subscription.generations,
								total: balance.subscription.total
							}
						: null,
					creditsUsd: balance?.credits?.usd ?? null,
					paysWithCredits: paysWithCredits(balance),
					checkedAt: app.balanceAt ? new Date(app.balanceAt).toISOString() : null,
					error: app.balanceError ? withoutKey(app.balanceError) : null
				},
				aiApp: {
					budget: await paidBudget(session),
					tabRole: queue.role,
					...(isDesktop() && { desktop: await desktopAccess() })
				},
				app: {
					version: __APP_VERSION__,
					desktop: isDesktop(),
					updateAvailable: readStore(pwa).available?.version ?? null
				}
			}
		};
	},
	async estimate_costs(args) {
		if (typeof args.characterId === 'string')
			return { data: await addedCost(args.characterId, args) };
		const settings = currentCreationSettings('characters').values;
		const draft = characterDraftWithDefaults(settings);
		const model = (args.model as CharacterModel | undefined) ?? draft.model ?? 'v3';
		const body = (args.bodySize as number | undefined) ?? draft.body ?? 64;
		if (args.directions !== undefined) setPreset(draft, String(args.directions));
		const character = newCharacter(
			{
				model,
				body,
				frame: args.bodySize === undefined && draft.frame ? draft.frame : autoFrame(body),
				directions: facingOf(draft)
			},
			costDefaults()
		);
		const count = (key: string, fallback = 0) => (args[key] as number | undefined) ?? fallback;
		const inputs = {
			...seedInputs(character),
			characters: count('characters', 1),
			moves: count('moves'),
			items: count('items'),
			states: count('states'),
			retries: count('retries', 1)
		};
		const result = characterCost(character, inputs, accountTier(app.balance) === 1);
		const each = result.toGo;
		const total = each * inputs.characters;
		return {
			data: {
				plan: {
					model,
					bodySize: body,
					directions: character.manifest.rig.directions.map((d) => d.id),
					characters: inputs.characters,
					moves: inputs.moves,
					items: inputs.items,
					states: inputs.states,
					retries: inputs.retries
				},
				generations: {
					character: result.setup.toGo,
					moves: result.moves.toGo,
					items: result.items.toGo,
					states: result.states.toGo,
					perCharacter: each,
					total
				},
				approxUsd: approxUsd(total, app.balance),
				note: 'A planning estimate with retries, in generations. Each start is bound by its own dry run quote, which is usually lower.'
			}
		};
	},
	async get_preferences(args) {
		if (args.section === 'promptSuggestions')
			return {
				data: {
					promptSuggestions: Object.fromEntries(
						SUGGESTION_LISTS.map((list) => [list, suggestionsOf(list)])
					)
				}
			};
		const keys = Object.keys(PREFERENCES).filter(
			(key) => args.section === undefined || key.startsWith(`${args.section}.`)
		);
		return { data: await readPreferences(keys) };
	},
	async set_preferences(args, signal) {
		await ready(signal);
		writable();
		const changes = Object.entries(args.values as Record<string, Value>);
		if (!changes.length) throw new AgentError('Give at least one preference in values.');
		const unknown = changes
			.map(([key]) => key)
			.filter((key) => !Object.hasOwn(PREFERENCES, key) && !Object.hasOwn(ACTIONS, key));
		if (unknown.length)
			throw new AgentError(
				`Not a preference an AI app may change: ${unknown.join(', ')}. get_preferences lists them; credentials, AI app access, spending, folders, Cloud Sync and Developer mode stay with the user.`,
				'unsupported'
			);
		const unsaved: string[] = [];
		for (const [key, value] of changes) {
			checkAbort(signal);
			const saved = Object.hasOwn(ACTIONS, key)
				? ACTIONS[key](value)
				: await PREFERENCES[key].write(value);
			if (!saved) unsaved.push(key);
		}
		return {
			data: {
				...(await readPreferences(
					changes.map(([key]) => key).filter((key) => Object.hasOwn(PREFERENCES, key))
				)),
				notSaved: unsaved,
				note: unsaved.length
					? 'These apply in this tab only: the browser could not save them.'
					: 'Saved on this device. Undo does not reverse preferences: set them back, or reset sections with set_preferences reset.'
			}
		};
	},
	/** The Studio suggestions editor's own edits, on one list. */
	async edit_or_delete_prompt_suggestions(args, signal) {
		await ready(signal);
		writable();
		const list = args.list as SuggestionListKey;
		const defaults = defaultSuggestions(list);
		let saved: boolean;
		switch (args.action) {
			case 'add': {
				const prompt = text(args.prompt, 2000).trim();
				if (!prompt) throw new AgentError('add needs a prompt.');
				saved = updateSuggestions(list, (current) =>
					addSuggestion(current, {
						id: `u_${crypto.randomUUID()}`,
						title: text(args.title, 80),
						prompt
					})
				);
				break;
			}
			case 'edit': {
				const id = suggestionIn(list, args.id);
				if (args.prompt === undefined && args.title === undefined)
					throw new AgentError('edit needs a prompt or a title.');
				// As in Studio, an empty field restores a built-in suggestion's own text; an added one needs a prompt.
				if (
					args.prompt !== undefined &&
					!text(args.prompt, 2000).trim() &&
					!defaults.some((entry) => entry.id === id)
				)
					throw new AgentError('A suggestion you added needs a prompt. Remove it instead.');
				saved = updateSuggestions(list, (current) => {
					let next = current;
					if (args.title !== undefined)
						next = editSuggestion(next, defaults, id, 'title', text(args.title, 80));
					if (args.prompt !== undefined)
						next = editSuggestion(next, defaults, id, 'prompt', text(args.prompt, 2000));
					return next;
				});
				break;
			}
			case 'delete': {
				const id = suggestionIn(list, args.id);
				saved = updateSuggestions(list, (current) => deleteSuggestion(current, defaults, id));
				break;
			}
			case 'move': {
				const id = suggestionIn(list, args.id);
				const position = args.position as number;
				if (position >= promptSuggestions(list).length)
					throw new AgentError(
						`position must be below ${promptSuggestions(list).length}, the length of ${list}.`
					);
				saved = updateSuggestions(list, (current) =>
					moveSuggestion(current, defaults, id, position)
				);
				break;
			}
			default:
				saved = resetSuggestionLists([list]);
		}
		if (!saved)
			throw new AgentError(
				'The browser could not save the prompt suggestions, so nothing changed.',
				'failed'
			);
		return { data: { list, suggestions: suggestionsOf(list) } };
	},
	async reset_preferences_or_delete_suggestions(args, signal) {
		await ready(signal);
		writable();
		const failed: string[] = [];
		for (const section of args.sections as string[]) {
			checkAbort(signal);
			// General is Settings' own reset (theme, language, panel side) plus panel auto-hide, which this section holds.
			if (section === 'general') {
				const failures = await resetSettings('general');
				if (failures.length || !setPanelSettings({ autoHide: true })) failed.push(section);
			} else if (section === 'promptSuggestions') {
				if (!resetAllSuggestions()) failed.push(section);
			} else if ((await resetSettings(section as ResetScope)).length) failed.push(section);
		}
		return {
			data: {
				reset: (args.sections as string[]).filter((section) => !failed.includes(section)),
				failed,
				note: 'Creation sections also reset their prompt suggestions, and mount the Riding pose and Attack with choices of the open character, as in Settings. Other work, backups and the key are kept.'
			}
		};
	},
	async open_studio(args, signal) {
		await ready(signal);
		if (args.screen === 'ai-apps') {
			if (workspaceCopy)
				throw new AgentError('A workspace copy has no AI apps settings.', 'unsupported');
			openSettings('ai-apps');
		} else if (args.screen === 'cloud') openSettings('cloud');
		else if (args.screen === 'project-folder') openSettings('export', 'project-folder');
		else openSettingsAccount();
		return {
			data: {
				opened: args.screen as string,
				note: 'Tell the user what to do there. PixelDoll never takes a key or a permission from an AI app.'
			}
		};
	},
	async set_view(args, signal) {
		await ready(signal);
		// Loaded before anything is checked or changed: a window that cannot load is refused, never reported as shown.
		if (args.allDirections === true) await lazy(() => import('../StageNote.svelte'));
		const id = String(args.characterId);
		if (id !== doc.id || !store.project) throw notOpenCharacter(id);
		const previewOnly = ['clipId', 'frame', 'playing', 'allDirections'].some(
			(key) => args[key] !== undefined
		);
		// Omitted, the view the user is in stays, unless a Preview choice asks for Preview.
		const mode =
			(args.mode as WorldMode | undefined) ?? (previewOnly ? 'preview' : experience.mode);
		if (mode !== 'preview' && previewOnly)
			throw new AgentError(
				'clipId, frame, playing and allDirections choose what Preview shows. Play shows the Play actions: render_play_sequence draws them.'
			);
		const { animations, directions } = store.project.manifest.rig;
		const clipId = (args.clipId as string | undefined) ?? ui.anim;
		const clip = animations.find((a) => a.id === clipId);
		if (mode === 'preview' && !clip)
			throw new AgentError(
				`No Move or State "${clipId}". Read clips[].id in inspect_character.`,
				'not_found'
			);
		const direction = (args.direction as DirectionName | undefined) ?? ui.dir;
		if (!directions.some((d) => d.id === direction))
			throw new AgentError(
				`No direction "${direction}". This character has: ${directions.map((d) => d.id).join(', ')}.`,
				'not_found'
			);
		if (args.frame !== undefined && !clip!.frames.some((f) => f.cell === args.frame))
			throw new AgentError(`Frame ${args.frame} is not in ${clip!.id} (0 to ${clip!.cells - 1}).`);
		// Studio shows every direction in View frames, its window over Preview. That window has its own zoom and draws held
		// items in the hand, so a Play view, the stage's zoom and Stow show only without it.
		const everyDirection = args.allDirections === true;
		const needsStage =
			(args.mode !== undefined && args.mode !== 'preview') ||
			args.zoom !== undefined ||
			args.stowed === true;
		if (everyDirection) {
			if (needsStage)
				throw new AgentError(
					'allDirections opens View frames, which has its own zoom and shows held items in the hand. Leave out zoom and stowed, or allDirections.'
				);
			if (viewCovered() || activeItemVariationComparison())
				throw new AgentError(
					'Another window or a Try On look is open in PixelDoll, so View frames cannot open. Ask the user to close it first.',
					'needs_user'
				);
		}
		checkAbort(signal);
		// A call that only reads the view leaves the user on the screen they are on.
		const read = Object.keys(args).length === 1;
		if (experience.screen !== 'studio' && !read) customize();
		// The user may have opened View frames, so it closes only for what it cannot show.
		if (ui.sheet === 'inspect' && (needsStage || args.allDirections === false)) {
			ui.sheet = null;
			// Closing resumes playback an enlarged frame paused, so it settles before this call sets its own.
			flushSync();
		}
		if (experience.mode !== mode) {
			setMode(mode);
			// Play starts over in a new view, so that settles before this call turns it.
			flushSync();
		}
		// Naming a direction turns View frames to it, as its own direction buttons do. Other choices keep what it shows.
		const all =
			everyDirection ||
			(args.allDirections === undefined && args.direction === undefined && ui.all);
		if (mode !== 'preview') ui.dir = direction;
		else if (args.frame !== undefined) showFrame(clip!.id, direction, args.frame as number);
		else {
			if (clip!.id !== ui.anim) ui.frame = 0;
			ui.anim = clip!.id;
			ui.dir = direction;
			if (args.playing !== undefined) ui.playing = args.playing as boolean;
		}
		ui.all = all;
		if (everyDirection) ui.sheet = 'inspect';
		// Studio's Stow toggle (R): held items show put away on selection, in Preview and in Play. It is a saved
		// preference, kept across characters and reloads.
		const stowSaved = args.stowed === undefined || setStowed(args.stowed as boolean);
		const fit = viewFit();
		if (args.zoom !== undefined) {
			// A multiple of the view's fit, kept within the bounds the zoom controls step through.
			const zoom = sharedZoom('studio', fit);
			experience.sceneZoom =
				args.zoom === null
					? null
					: Math.min(zoom.max, Math.max(zoom.min, (args.zoom as number) * fit));
		}
		const { sceneZoom } = experience;
		const inFrames = ui.sheet === 'inspect';
		// Play turns as it travels and keeps that facing; Preview and View frames show their own.
		const facing =
			mode === 'preview' || inFrames
				? undefined
				: experience.play?.face(
						directions.map((d) => d.id),
						{ side: mode === 'side', facing: ui.dir },
						args.direction as DirectionName | undefined
					);
		const covered =
			viewCovered() ||
			experience.screen !== 'studio' ||
			// The panel of a very small window takes the whole stage. View frames opens over it.
			(!inFrames && experienceLayout(innerWidth, innerHeight).panelOnly)
				? 'Another PixelDoll window, panel or screen covers this view until the user closes or leaves it.'
				: read &&
					document.querySelector('.agent-evidence:modal') &&
					'Frames from an earlier call cover this view until set_view changes it.';
		const shown = animations.find((a) => a.id === ui.anim)?.frames;
		return {
			data: {
				characterId: id,
				// View frames hides the stage: a Play view behind it, Stow and its zoom are not what the user sees.
				...((mode === 'preview' || !inFrames) && { mode }),
				direction: facing ?? ui.dir,
				...(!stowSaved && {
					stowNotSaved:
						'Stow changed, but this browser could not save it: it lasts until Studio reloads.'
				}),
				...((mode === 'preview' || inFrames) && {
					clipId: ui.anim,
					playing: ui.playing,
					...(!ui.playing && shown?.length && { frame: shown[ui.frame % shown.length].cell }),
					// Sent back, false closes View frames, so it is left out while that window shows one direction.
					...((all || !inFrames) && { allDirections: inFrames })
				}),
				...(!inFrames && {
					stowed: experience.stowed,
					// Null fits the view. Before the first stage is drawn there is no fit to compare a chosen zoom with.
					...((sceneZoom === null || fit) && {
						zoom: sceneZoom === null ? null : Math.round((sceneZoom / fit) * 100) / 100
					})
				}),
				...(covered && { covered })
			}
		};
	},
	async get_problem_report(args, signal): Promise<ToolResult> {
		await ready(signal);
		if (args.activityId === undefined && args.problemId === undefined) {
			if (Array.isArray(args.include) && args.include.length)
				throw new AgentError(
					'include needs problemId or activityId: the details belong to one report.',
					'invalid'
				);
			return {
				data: {
					// Studio's general Report a problem: a blank issue form the user fills in.
					issueUrl: `${repository}/issues/new?template=${ISSUE_TEMPLATE}`,
					recent: recentProblems().map(({ id, at, problem }) => ({
						problemId: id,
						at: new Date(at).toISOString(),
						title: problemReport(problem).title
					})),
					note: 'recent lists the problems Studio showed a Report button for in this tab, newest first. Pass problemId for its report.'
				}
			};
		}
		// Private details only when the user asked for them: they become public once the user files the issue.
		const include = (Array.isArray(args.include) ? args.include : []) as PrivateDetailId[];
		let problem;
		if (args.problemId !== undefined) {
			const shown = recentProblems().find(({ id }) => id === args.problemId);
			if (!shown)
				throw new AgentError(
					`No recent problem "${String(args.problemId)}". get_problem_report without arguments lists them.`,
					'not_found'
				);
			problem = shown.problem;
		} else {
			const id = String(args.activityId);
			const record = queue
				.snapshot()
				.jobs.find(
					(job) =>
						(job.id === id || job.activityScope === id) &&
						(job.state === 'failed' || job.state === 'lost')
				);
			if (!record)
				throw new AgentError(
					`No failed PixelLab request for "${id}". get_activity lists failed work.`,
					'not_found'
				);
			problem = jobProblem(record);
		}
		const canInclude = linkDetailIds(problem);
		const missing = include.filter((id) => !canInclude.includes(id));
		if (missing.length)
			throw new AgentError(
				`This report has no ${missing.join(', ')} to add. canInclude: ${canInclude.join(', ') || 'none'}.`,
				'invalid'
			);
		const report = problemReport(problem, include);
		return {
			data: {
				text: reportText(report),
				issueUrl: reportUrl(report),
				canInclude,
				note: `${
					include.length
						? 'It includes the private details asked for, with any PixelLab key removed; they become public when the user files it.'
						: 'Safe to share: it holds no key, prompts or artwork.'
				}${canInclude.length && !include.length ? ' Only if the user asks, include adds canInclude details to help debug it.' : ''} Only the user files the issue.`
			}
		};
	}
};

/** What more items, moves or States cost on a saved character, with what it still lacks, as Studio's cost sheet prices it. */
async function addedCost(characterId: string, args: Record<string, unknown>) {
	const fixed = ['characters', 'model', 'bodySize', 'directions'].filter((key) => key in args);
	if (fixed.length)
		throw new AgentError(
			`characterId prices the saved character as it is: leave out ${fixed.join(', ')}.`
		);
	const rec = (await listProjects()).find(
		({ id, origin }) => id === characterId && origin === 'studio'
	);
	if (!rec)
		throw new AgentError(`No saved character "${characterId}". Call list_characters.`, 'not_found');
	const character = characterOf(rec.id, rec.manifest, costDefaults(), !!rec.character?.id);
	const seed = seedInputs(character);
	const added = (key: 'moves' | 'items' | 'states') => (args[key] as number | undefined) ?? 0;
	const inputs = {
		...seed,
		moves: seed.moves + added('moves'),
		items: seed.items + added('items'),
		states: seed.states + added('states'),
		retries: (args.retries as number | undefined) ?? 1
	};
	const result = characterCost(character, inputs, accountTier(app.balance) === 1);
	return {
		plan: {
			characterId,
			added: { moves: added('moves'), items: added('items'), states: added('states') },
			retries: inputs.retries
		},
		generations: {
			moves: result.moves.toGo,
			items: result.items.toGo,
			states: result.states.toGo,
			total: result.toGo
		},
		approxUsd: approxUsd(result.toGo, app.balance),
		note: 'A planning estimate with retries, in generations, including what the character still lacks: new items posed on every move. Each start is bound by its own quote, which is usually lower.'
	};
}
