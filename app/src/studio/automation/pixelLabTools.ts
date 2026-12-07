// PixelLab library tools for agents. They only read: GET /characters and each State's equipment export (account), and
// the public character ZIP (no credentials), never a POST, so nothing here can spend credits. Results carry no token,
// prompt or remote URL.
import { app, getKeyRevision } from '../../lib/app.svelte.ts';
import { ApiError } from '../../lib/pixellab/client.ts';
import {
	characterId,
	downloadCharacter,
	downloadEquipment,
	listCharacters
} from '../../lib/pixellab/library.ts';
import { clipKind } from '../../lib/runtime/timeline.js';
import {
	CharacterImportError,
	saveImportedCharacter,
	type CharacterImportState
} from '../../lib/store/import.ts';
import { readEquippedCharacter } from '../../lib/store/pixelLabEquipment.ts';
import { errorText } from '../../lib/message.ts';
import {
	doc,
	duringCharacterEdit,
	openProject,
	openingProjectId,
	pixelLabLinkBlocked,
	readCharacterForExport,
	refreshProjects,
	store
} from '../state.svelte.ts';
import { linkPixelLabCharacter } from '../pixelLabCharacterLink.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { listed } from './freeTools.ts';
import { describeDirections, withDirections } from './importDirections.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';

const PAGE = 20; // listCharacters always asks PixelLab for 20
const NO_POST = 'GET only: nothing was generated or charged.';

function clip(value: unknown, max: number) {
	const chars = [...(typeof value === 'string' ? value : '')];
	return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
}

/** Only a character UUID or a pixellab.ai creator link is accepted, never another fetch destination. */
function pixelLabId(value: unknown, field: string): string {
	const bad = new AgentError(
		`${field} must be a PixelLab character ID or a pixellab.ai creator link.`
	);
	if (typeof value !== 'string' || value.length > 500) throw bad;
	try {
		return characterId(value);
	} catch {
		throw bad;
	}
}

function failure(e: unknown, what: string): never {
	if (e instanceof ApiError)
		throw e.status === 401 || e.status === 403
			? new AgentError(
					'PixelLab rejected the connection. Ask the user to reconnect in PixelDoll.',
					'needs_user'
				)
			: new AgentError(
					`PixelLab could not ${what} (status ${e.status}). Try again later.`,
					'failed'
				);
	throw e;
}

/** The ZIP's States, for standingStateId, moveStateIds and poseStateIds. */
const statesOf = (states: readonly CharacterImportState[] = [], standing?: string) =>
	states.slice(0, 50).map((state) => ({
		id: state.id,
		name: clip(state.name, 100),
		...(state.id === standing && { standing: true }),
		moves: state.animations,
		...(state.poseCompatible !== undefined && { poseCompatible: state.poseCompatible }),
		...(state.movesCompatible !== undefined && { movesCompatible: state.movesCompatible })
	}));

const stateIds = (value: unknown, field: string) =>
	value === undefined ? undefined : (value as unknown[]).map((id) => pixelLabId(id, field));

export const pixelLabTools: Record<string, ToolHandler> = {
	async list_pixellab_characters(args, signal) {
		await ready(signal);
		const key = app.key,
			revision = getKeyRevision();
		if (!key || app.keyRejected)
			throw new AgentError(
				'PixelDoll is not connected to PixelLab. Ask the user to connect their account.',
				'needs_user'
			);
		// PixelLab pages by offset; the cursor carries it as an opaque string like the other list tools.
		if (args.cursor !== undefined && !/^[1-9]\d*$/.test(String(args.cursor)))
			throw new AgentError('input.cursor must be the nextCursor of the previous page.');
		const offset = args.cursor === undefined ? 0 : Number(args.cursor),
			limit = args.limit === undefined ? PAGE : Number(args.limit);
		let page;
		try {
			page = await listCharacters(key, offset, signal);
		} catch (e) {
			checkAbort(signal);
			failure(e, 'list characters');
		}
		checkAbort(signal);
		// A different account's characters must never answer for this call.
		if (getKeyRevision() !== revision || app.key !== key)
			throw new AgentError(
				'The PixelLab connection changed during the call. Nothing was returned; call again.',
				'not_ready'
			);
		const rows = Array.isArray(page.characters) ? page.characters : [];
		const characters = rows.slice(0, limit).flatMap((c) => {
			let id: string;
			try {
				id = characterId(c.id);
			} catch {
				return [];
			}
			const size = c.size && Number.isFinite(c.size.width) && Number.isFinite(c.size.height);
			return [
				{
					id,
					name: clip(c.name, 200),
					directions: Number(c.directions) || 0,
					animationCount: Number(c.animation_count) || 0,
					size: size ? { width: c.size!.width, height: c.size!.height } : null
				}
			];
		});
		const total = Number.isFinite(page.total) ? page.total : offset + rows.length,
			next = offset + Math.min(limit, rows.length);
		return {
			data: {
				request: NO_POST,
				total,
				characters,
				nextCursor: next < total && rows.length ? String(next) : null
			}
		};
	},

	async import_pixellab_character(args, signal) {
		await ready(signal);
		const id = pixelLabId(args.pixelLabId, 'pixelLabId');
		let bytes;
		try {
			// The ZIP endpoint is public; no account token is sent.
			bytes = await downloadCharacter(id, signal);
		} catch (e) {
			checkAbort(signal);
			throw e;
		}
		checkAbort(signal);
		// As Studio's PixelLab import: the character's own State stands unless another is chosen, every State's compatible
		// moves and poses come in by default, and each State the import takes brings its items when PixelLab is connected.
		const standing =
			args.standingStateId === undefined ? id : pixelLabId(args.standingStateId, 'standingStateId');
		const moveIds = stateIds(args.moveStateIds, 'moveStateIds'),
			poseIds = stateIds(args.poseStateIds, 'poseStateIds');
		const same = (a: string) => (b: string) => a.toLowerCase() === b.toLowerCase();
		const takes = (state: string) =>
			same(state)(standing) ||
			!moveIds ||
			moveIds.some(same(state)) ||
			!poseIds ||
			poseIds.some(same(state));
		const key = app.key,
			revision = getKeyRevision(),
			connected = !!key && !app.keyRejected;
		let read;
		try {
			read = await readEquippedCharacter(
				bytes,
				standing,
				moveIds ?? 'all',
				poseIds ?? { exclude: [] },
				connected ? (state) => downloadEquipment(key, state, signal) : undefined,
				takes,
				{ aborted: () => signal.aborted }
			);
		} catch (e) {
			checkAbort(signal);
			if (e instanceof CharacterImportError)
				throw new AgentError(
					`${e.message} States: ${JSON.stringify(statesOf(e.states, e.stateId))}`,
					'invalid'
				);
			throw e;
		}
		checkAbort(signal);
		// Another account's items must never come in with this one's import.
		if (connected && (getKeyRevision() !== revision || app.key !== key))
			throw new AgentError(
				'The PixelLab connection changed during the call. Nothing was imported; call again.',
				'not_ready'
			);
		const { result, failure, failures, others } = read;
		// As the library import: the character comes from PixelLab, so its standing art needs no recheck.
		if (result.extra.character) delete result.extra.character.verifyStanding;
		const missed = [...failures.keys()].filter(takes);
		const equipment: Json = !connected
			? {
					included: false,
					reason: 'Ask the user to connect PixelLab in PixelDoll to bring its items.'
				}
			: failure && !others
				? { included: false, reason: errorText(failure).slice(0, 320) }
				: others || missed.length
					? {
							included: true,
							leftOutStates: others
								? 'every State but the standing one'
								: missed.map(
										(state) => result.states?.find((entry) => same(entry.id)(state))?.name ?? state
									),
							reason: errorText(failure ?? failures.get(missed[0])).slice(0, 320)
						}
					: { included: true };
		const { imported, leftOutClips } = await withDirections(
			result,
			args.directions as DirectionName[] | undefined,
			args.mirrored as DirectionName[] | undefined
		);
		const name =
			typeof args.name === 'string' && args.name.trim()
				? args.name
				: imported.project.manifest.name.slice(0, 60);
		const m = imported.project.manifest;
		const summary: Record<string, Json> = {
			request: NO_POST,
			name: name.trim(),
			states: statesOf(result.states, result.stateId),
			equipment,
			...describeDirections(m.rig.directions),
			...(leftOutClips.length && { leftOutClips }),
			moves: m.rig.animations.filter((a) => clipKind(a) === 'move').length,
			items: m.items.filter((item) => item.slot !== 'body').length,
			warnings: imported.warnings.slice(0, 5).map((w) => clip(w, 300))
		};
		if (args.dryRun === true) return { data: { ...summary, saved: false } };
		checkAbort(signal);
		// Always a new character: saveImportedCharacter never overwrites a saved one.
		const savedId = await saveImportedCharacter(imported, name, () => checkAbort(signal));
		const libraryRefreshed = await refreshProjects();
		return { data: { characterId: savedId, libraryRefreshed, opened: false, ...summary } };
	},

	async link_pixellab_character(args, signal): Promise<ToolResult> {
		await ready(signal);
		const id = typeof args.characterId === 'string' ? args.characterId : '';
		if (!id.startsWith('rig-'))
			throw new AgentError(
				'Only a saved character can be linked, not the demo. Use list_characters.',
				'invalid'
			);
		const wanted = pixelLabId(args.pixelLabId, 'pixelLabId');
		await listed(id);
		const read = await readCharacterForExport(id);
		if (read.missingImages)
			throw new AgentError('Saved artwork could not be read. Try again shortly.', 'not_ready');
		checkAbort(signal);
		const expectedId = read.record?.character?.id || undefined;
		if (expectedId?.toLowerCase() === wanted.toLowerCase())
			return {
				data: {
					request: NO_POST,
					characterId: id,
					pixelLabId: expectedId,
					linked: true,
					unchanged: true
				}
			};
		if (expectedId && args.replace !== true)
			throw new AgentError(
				`"${id}" is already linked to another PixelLab character. Pass replace true to relink it.`,
				'invalid'
			);
		const project = doc.id === id && store.project ? store.project : read.project;
		await duringCharacterEdit(async () => {
			await linkPixelLabCharacter(id, project, wanted, {
				expectedId,
				signal,
				assertAvailable: () => {
					checkAbort(signal);
					const block = pixelLabLinkBlocked(id);
					if (block) throw block;
				}
			});
			if (doc.id === id && !openingProjectId()) await openProject(id, { quiet: true });
		});
		return {
			data: {
				request: NO_POST,
				characterId: id,
				pixelLabId: wanted,
				linked: true,
				replaced: !!expectedId
			}
		};
	}
};
