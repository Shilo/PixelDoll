import { validAnimationId } from '../rig/rig.ts';
import { playbackClips } from '../runtime/timeline.js';
import { LocalizedError, message, type Message } from '../message.ts';
import { EXPORT_ENGINES, type Engine, type Manifest } from './manifest.ts';
import * as db from './db.ts';
import { workspaceCopy } from './workspace-mode.ts';

export interface ExportSettings {
	engine: Engine;
	dressedCharacterSheets: boolean;
	/** Include one horizontal PNG strip per facing for the PNG + JSON target. */
	directionStrips?: boolean;
	/** Bake mirrored directions into their own sheet rows instead of letting runtimes flip their source rows. */
	mirroredFrames?: boolean;
	/** Include pre-cut upper/lower body fragments for moving attacks when the target supports them. */
	actionLayers: boolean;
	playOnce: string[];
}
export type ExportSettingChange =
	| { engine: Engine }
	| { dressedCharacterSheets: boolean }
	| { directionStrips: boolean }
	| { mirroredFrames: boolean }
	| { actionLayers: boolean }
	| { animation: string; playOnce: boolean };
export const EXPORT_SETTINGS_KEY = 'studio-export-settings';
export const DEFAULT_EXPORT_ENGINE = 'generic' satisfies Engine;
export const defaultExportSettings = (): ExportSettings => ({
	engine: DEFAULT_EXPORT_ENGINE,
	dressedCharacterSheets: false,
	actionLayers: false,
	playOnce: []
});
const CHANNEL = 'pixeldoll-export-settings';
/** Only the explicit Reset in Export repairs these, so every reader that surfaces one points the user there. */
export class InvalidExportSettings extends LocalizedError {
	constructor(english: string) {
		super(
			`${english} Open Export, then choose Reset export settings.`,
			'export.settings.resetRequired'
		);
	}
}
export class InvalidAnimationNames extends Error {}

/** Notifications carry no preferences. Opening or refocusing Export remains the fallback when channels are unavailable. */
export function subscribeExportSettings(listener: () => void): () => void {
	if (workspaceCopy || typeof BroadcastChannel === 'undefined') return () => {};
	try {
		const channel = new BroadcastChannel(CHANNEL);
		channel.onmessage = () => listener();
		return () => channel.close();
	} catch (error) {
		console.warn('Could not listen for export settings changes in other tabs.', error);
		return () => {};
	}
}

function notifySettingsChanged(): void {
	if (workspaceCopy || typeof BroadcastChannel === 'undefined') return;
	let channel: BroadcastChannel | undefined;
	try {
		channel = new BroadcastChannel(CHANNEL);
		channel.postMessage(null);
	} catch (error) {
		// A committed write remains successful if this optional invalidation cannot be delivered.
		console.warn('Could not notify other tabs about export settings changes.', error);
	} finally {
		channel?.close();
	}
}

function animationName(value: string): string {
	const name = value.trim().toLowerCase();
	if (!validAnimationId(name))
		throw new Error(
			'Animation names must contain lowercase letters, numbers, hyphens or underscores.'
		);
	return name;
}

/** Persist canonical names only. An unreadable preference is a visible error, never a silent replacement with defaults. */
export function checkedSettings(value: unknown): ExportSettings {
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		throw new InvalidExportSettings('Saved export settings are invalid.');
	const stored = value as Partial<ExportSettings>;
	const invalid =
		'Saved export settings must contain a supported format, valid file options and unique lowercase animation names.';
	if (
		!EXPORT_ENGINES.some((engine) => engine === stored.engine) ||
		typeof stored.dressedCharacterSheets !== 'boolean' ||
		(stored.directionStrips !== undefined && typeof stored.directionStrips !== 'boolean') ||
		(stored.mirroredFrames !== undefined && typeof stored.mirroredFrames !== 'boolean') ||
		(stored.actionLayers !== undefined && typeof stored.actionLayers !== 'boolean') ||
		!Array.isArray(stored.playOnce)
	)
		throw new InvalidExportSettings(invalid);
	const names = new Set<string>();
	// Visit holes without copying the array: even a corrupt sparse length must fail before allocating its declared size.
	for (const name of stored.playOnce) {
		if (typeof name !== 'string' || !validAnimationId(name) || names.has(name))
			throw new InvalidExportSettings(invalid);
		names.add(name);
	}
	return {
		engine: stored.engine!,
		dressedCharacterSheets: stored.dressedCharacterSheets,
		...(stored.directionStrips === true ? { directionStrips: true } : {}),
		...(stored.mirroredFrames === true ? { mirroredFrames: true } : {}),
		actionLayers: stored.actionLayers === true,
		playOnce: [...names].sort()
	};
}

export async function readExportSettings(): Promise<ExportSettings> {
	const saved = await db.get<unknown>('projects', EXPORT_SETTINGS_KEY);
	return saved === undefined ? defaultExportSettings() : checkedSettings(saved);
}

export async function resetExportSettings(): Promise<void> {
	await db.update('projects', EXPORT_SETTINGS_KEY, defaultExportSettings);
	notifySettingsChanged();
}

/** Explicit recovery changes only invalid preferences, preserving a repair another tab has already committed. */
export async function resetInvalidExportSettings(): Promise<ExportSettings> {
	const committed = await db.update<ExportSettings>('projects', EXPORT_SETTINGS_KEY, (current) => {
		if (current === undefined) return defaultExportSettings();
		try {
			return checkedSettings(current);
		} catch (error) {
			if (!(error instanceof InvalidExportSettings)) throw error;
			return defaultExportSettings();
		}
	});
	notifySettingsChanged();
	return structuredClone(committed);
}

/** Patch one field against the latest transaction record so independent tab changes are retained. */
export async function saveExportSetting(change: ExportSettingChange): Promise<ExportSettings> {
	const committed = await db.update<ExportSettings>('projects', EXPORT_SETTINGS_KEY, (current) => {
		const settings = current === undefined ? defaultExportSettings() : checkedSettings(current);
		if ('animation' in change) {
			if (typeof change.animation !== 'string' || typeof change.playOnce !== 'boolean')
				throw new Error('Choose an animation and whether it plays once.');
			const name = animationName(change.animation),
				names = new Set(settings.playOnce);
			if (change.playOnce) names.add(name);
			else names.delete(name);
			settings.playOnce = [...names].sort();
		} else if ('engine' in change) {
			if (!EXPORT_ENGINES.includes(change.engine))
				throw new Error('Choose a supported export format.');
			settings.engine = change.engine;
		} else if ('actionLayers' in change) {
			if (typeof change.actionLayers !== 'boolean')
				throw new Error('Include moving attack layers must be true or false.');
			settings.actionLayers = change.actionLayers;
		} else if ('mirroredFrames' in change) {
			if (typeof change.mirroredFrames !== 'boolean')
				throw new Error('Include mirrored frames must be true or false.');
			if (change.mirroredFrames) settings.mirroredFrames = true;
			else delete settings.mirroredFrames;
		} else if ('directionStrips' in change) {
			if (typeof change.directionStrips !== 'boolean')
				throw new Error('Include direction strips must be true or false.');
			if (change.directionStrips) settings.directionStrips = true;
			else delete settings.directionStrips;
		} else {
			if (typeof change.dressedCharacterSheets !== 'boolean')
				throw new Error('Include dressed character sheets must be true or false.');
			settings.dressedCharacterSheets = change.dressedCharacterSheets;
		}
		return settings;
	});
	notifySettingsChanged();
	return structuredClone(committed);
}

/** Apply only to an export copy. Imported metadata never changes the user's global preferences. */
export function applyExportSettings(manifest: Manifest, settings: ExportSettings): void {
	const names = new Set(checkedSettings(settings).playOnce);
	for (const { id, clip } of playbackClips(manifest.rig.animations))
		clip.loop = clip.moveLoop ?? !names.has(animationName(id));
}

/** Remembered names remain available after deleting or renaming the last character that used them. */
export function animationNames(manifests: readonly Manifest[], settings: ExportSettings): string[] {
	const names = new Set(checkedSettings(settings).playOnce);
	for (const manifest of manifests) {
		const invalid = `Character "${manifest?.name ?? 'Unknown'}" has invalid animation names in storage.`;
		if (!manifest?.rig || !Array.isArray(manifest.rig.animations))
			throw new InvalidAnimationNames(invalid);
		for (const animation of manifest.rig.animations)
			if (typeof animation?.id !== 'string') throw new InvalidAnimationNames(invalid);
		for (const { id } of playbackClips(manifest.rig.animations)) {
			if (typeof id !== 'string' || !validAnimationId(id.trim().toLowerCase()))
				throw new InvalidAnimationNames(invalid);
			names.add(animationName(id));
		}
	}
	return [...names].sort();
}

/** An unrelated damaged character must not block exporting the current character. */
export function exportAnimationCatalog(
	current: Manifest | undefined,
	others: readonly Manifest[],
	settings: ExportSettings
): { names: string[]; warnings: string[]; warningMessages: Message[] } {
	const names = new Set(animationNames(current ? [current] : [], settings)),
		warnings: string[] = [],
		warningMessages: Message[] = [];
	for (const manifest of others) {
		try {
			for (const name of animationNames([manifest], settings)) names.add(name);
		} catch (error) {
			if (!(error instanceof InvalidAnimationNames)) throw error;
			warnings.push(
				`Some moves from ${manifest?.name ?? 'another character'} are missing from settings.`
			);
			warningMessages.push(
				manifest?.name == null
					? message('export.warnings.missingOtherMoves')
					: message('export.warnings.missingNamedMoves', { name: manifest.name })
			);
		}
	}
	return { names: [...names].sort(), warnings, warningMessages };
}
