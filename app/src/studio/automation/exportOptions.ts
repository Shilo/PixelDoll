// Export choices the Export sheet offers beside the quick ZIP contents: which moves play once, moving-attack action layers
// and the RPG Maker walk. Checked against the character so a bad id is a clear refusal, never a silently different ZIP.
import { lazy } from '../../lib/lazy.ts';
import { playbackClips } from '../../lib/runtime/timeline.js';
import { get } from '../../lib/store/db.ts';
import type { Engine, Manifest } from '../../lib/store/manifest.ts';
import type { StoredProject } from '../../lib/store/project.ts';
import type { CharacterZipOptions } from '../download.svelte.ts';
import { doc, store } from '../state.svelte.ts';
import { AgentError } from './contract.ts';

const isRpgMaker = (engine?: string) => engine === 'rpg-maker' || engine === 'rpg-maker-xp';

/** The engine and file options that cannot go together, checked before anything is read. */
export function checkEngineOptions(engine: string, options: CharacterZipOptions | undefined) {
	if (options?.directionStrips && engine !== 'generic')
		throw new AgentError('Direction strips require the generic PNG + JSON format.');
	if (isRpgMaker(engine)) {
		if (options?.dressedCharacterSheets)
			throw new AgentError('RPG Maker packages do not include dressed outfit sheets.');
		if (options?.mirroredFrames !== undefined)
			throw new AgentError('RPG Maker uses its own facing layout. Omit mirroredFrames.');
	} else if (options?.rpgMakerWalk !== undefined)
		throw new AgentError('rpgMakerWalk applies only to the rpg-maker and rpg-maker-xp engines.');
}

async function savedManifest(characterId: string): Promise<Manifest> {
	if (doc.id === characterId && store.project && !doc.loading) return store.project.manifest;
	const record = await get<StoredProject>('projects', characterId);
	if (!record?.manifest)
		throw new AgentError('No saved character with this id. Use list_characters.', 'not_found');
	return record.manifest;
}

/** The options as the ZIP builder takes them: playOnce as the playback names the Export sheet stores. */
export async function zipOptionsFor(
	characterId: string,
	engine: Engine | undefined,
	options: CharacterZipOptions | undefined
): Promise<CharacterZipOptions | undefined> {
	checkEngineOptions(engine ?? 'generic', options);
	if (!options || (!options.playOnce && !options.actionLayers && !options.rpgMakerWalk))
		return options;
	const manifest = await savedManifest(characterId);
	const resolved = { ...options };
	if (options.playOnce) {
		const clips = playbackClips(manifest.rig.animations);
		resolved.playOnce = options.playOnce.map((wanted) => {
			const clip = clips.find(({ key, id }) => key === wanted || id === wanted);
			if (!clip)
				throw new AgentError(
					`No Move or State "${wanted}" on this character. Use clips[].id from inspect_character.`,
					'not_found'
				);
			return clip.id.toLowerCase();
		});
	}
	if (options.actionLayers) {
		const { ACTION_LAYER_ENGINES } = await lazy(() => import('../../lib/export/export.ts'));
		if (!ACTION_LAYER_ENGINES.includes(engine ?? 'generic'))
			throw new AgentError(
				`Action layers need one of these engines: ${ACTION_LAYER_ENGINES.join(', ')}.`
			);
	}
	if (options.rpgMakerWalk !== undefined) {
		const { walkMoves } = await lazy(() => import('../../lib/export/rpg-maker.ts'));
		const walks = walkMoves(manifest).map(({ id }) => id);
		if (!walks.includes(options.rpgMakerWalk))
			throw new AgentError(
				walks.length
					? `rpgMakerWalk must be one of: ${walks.join(', ')}.`
					: 'This character has no walk Move RPG Maker can step through.',
				'not_found'
			);
	}
	return resolved;
}
