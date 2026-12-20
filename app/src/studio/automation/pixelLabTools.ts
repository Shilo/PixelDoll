// PixelLab library tools for agents. They read account assets and download public images without credentials. Gallery
// listing and retrieval use PixelLab's read-only MCP calls. None of these operations submits a generation.
import { app, getKeyRevision } from '../../lib/app.svelte.ts';
import { displayMessage } from '../../lib/i18n.ts';
import { ApiError } from '../../lib/pixellab/client.ts';
import {
	characterId,
	downloadArt,
	downloadCharacter,
	downloadEquipment,
	getObject,
	listCharacters,
	listObjects,
	objectArt
} from '../../lib/pixellab/library.ts';
import { drawnFacings, hasStanding, standingArt } from '../../lib/handmade/item.ts';
import { loadProject } from '../../lib/store/project.ts';
import { clipKind } from '../../lib/runtime/timeline.js';
import {
	CharacterImportError,
	saveImportedCharacter,
	type CharacterImportState
} from '../../lib/store/import.ts';
import { readEquippedCharacter } from '../../lib/store/pixelLabEquipment.ts';
import { errorText } from '../../lib/message.ts';
import {
	addHandItem,
	doc,
	duringCharacterEdit,
	flushSave,
	isDemo,
	openProject,
	openingProjectId,
	pixelLabLinkBlocked,
	readCharacterForExport,
	refreshProjects,
	store
} from '../state.svelte.ts';
import { placeArtFacings } from '../artFile.ts';
import { categories } from '../slots.ts';
import { linkPixelLabCharacter } from '../pixelLabCharacterLink.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	NotConnectedError,
	checkAbort,
	requireSlotIn,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { listed } from './freeTools.ts';
import { describeDirections, withDirections } from './importDirections.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';

const PAGE = 20; // listCharacters always asks PixelLab for 20
const NO_POST = 'GET only: nothing was generated or charged.';
const artworkId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function galleryArtworkId(id: string) {
	return /^gallery:/i.test(id) && artworkId.test(id.slice(8))
		? `gallery:${id.slice(8)}`
		: undefined;
}

async function artworkConnection(signal: AbortSignal) {
	await ready(signal);
	const { key } = app;
	const revision = getKeyRevision();
	if (!key || app.keyRejected) throw new NotConnectedError();
	const check = () => {
		checkAbort(signal);
		if (getKeyRevision() !== revision || app.key !== key || app.keyRejected)
			throw new AgentError(
				'The PixelLab connection changed. Run the artwork call again.',
				'not_ready'
			);
	};
	return { key, check };
}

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

export const pixelLabArtworkTools: Record<'list' | 'keep', ToolHandler> = {
	async list(args, signal) {
		const { key, check } = await artworkConnection(signal);
		const offset = args.cursor === undefined ? 0 : Number(args.cursor);
		if (!Number.isSafeInteger(offset) || offset < 0)
			throw new AgentError('Pass the nextCursor from the previous artwork page.');
		const source = args.source;
		if (source !== 'objects' && source !== 'gallery')
			throw new AgentError('Choose objects or gallery.');
		const limit = Math.min(PAGE, Number(args.limit ?? PAGE));
		try {
			if (source === 'objects') {
				const page = await listObjects(key, offset, signal);
				check();
				const rows = page.objects.slice(0, limit);
				const entries = rows
					.filter(
						(entry) => artworkId.test(entry.id) && (entry.status ?? 'completed') === 'completed'
					)
					.map(({ id, name, size, directions }) => ({
						candidateId: id,
						name: clip(name, 120),
						size,
						directions
					}));
				const next = offset + rows.length;
				return {
					data: {
						source,
						entries,
						total: page.total,
						nextCursor: rows.length && next < page.total ? String(next) : null
					}
				};
			}
			const { listGallery } = await import('../../lib/pixellab/gallery.ts');
			check();
			const page = await listGallery(key, offset, signal);
			check();
			const rows = page.images.slice(0, limit);
			const entries = rows.flatMap(({ id, description, width, height }) => {
				const candidateId = galleryArtworkId(id);
				return candidateId
					? [
							{
								candidateId,
								name: clip(description, 120),
								width: width ?? null,
								height: height ?? null
							}
						]
					: [];
			});
			const next = offset + rows.length;
			return {
				data: {
					source,
					entries,
					total: page.total,
					nextCursor: rows.length && next < page.total ? String(next) : null
				}
			};
		} catch (error) {
			check();
			failure(error, 'list artwork');
		}
	},
	async keep(args, signal) {
		const { key, check } = await artworkConnection(signal);
		const target = String(args.characterId);
		const source = args.source;
		const supplied = String(args.candidateId);
		const id =
			source === 'objects' ? artworkId.test(supplied) && supplied : galleryArtworkId(supplied);
		if (!id)
			throw new AgentError('Choose a candidateId from list_shared_items for the same source.');
		if (args.acknowledgeFit !== undefined)
			throw new AgentError('acknowledgeFit applies to previews from another local character.');
		const name = typeof args.name === 'string' ? args.name.trim() : '';
		if (!name) throw new AgentError('Give the item a name.');
		const current = () => {
			check();
			if (target !== doc.id || openingProjectId() || doc.loading || doc.error || isDemo())
				throw new AgentError(
					'Open the requested editable character before importing its artwork.',
					'not_ready'
				);
		};
		current();
		await flushSave();
		const { rec } = await loadProject(target);
		current();
		const { manifest } = rec;
		if (typeof args.slot !== 'string' || !args.slot)
			throw new AgentError('Choose a Wardrobe slot for the item.');
		const slot = args.slot;
		requireSlotIn(
			slot,
			categories(manifest).map(({ key }) => key)
		);
		const facings = drawnFacings(manifest);
		if (!hasStanding(manifest) || !facings.length)
			throw new AgentError('The character needs a Standing pose for artwork intake.', 'not_ready');
		const facing =
			args.direction === undefined ? facings[0] : facings.find((dir) => dir === args.direction);
		if (!facing) throw new AgentError(`Choose a drawn facing: ${facings.join(', ')}.`);
		let files: File[];
		try {
			if (source === 'objects') {
				const object = await getObject(key, id, signal);
				current();
				if (object.status && object.status !== 'completed')
					throw new AgentError(
						'That object is not ready. Choose a finished object from list_shared_items.',
						'not_ready'
					);
				files = await Promise.all(
					objectArt(object, facings).map(({ url, name }) => downloadArt(url, name, signal))
				);
			} else {
				const { readGalleryFrame } = await import('../../lib/pixellab/gallery.ts');
				current();
				const image = await readGalleryFrame(key, id, signal);
				files = [new File([image], 'gallery.png', { type: image.type })];
			}
		} catch (error) {
			current();
			failure(error, 'read that artwork');
		}
		current();
		const art = await placeArtFacings(files, facings, facing, manifest.rig.cell);
		current();
		const { item, notes, worn } = await addHandItem(
			target,
			{ name, slot, art },
			standingArt(manifest),
			current
		);
		return {
			data: {
				characterId: target,
				itemId: item.id,
				name: item.name,
				slot,
				facings: [...art.keys()],
				worn,
				notes: notes.map(displayMessage)
			}
		};
	}
};

export const pixelLabTools: Record<string, ToolHandler> = {
	async list_pixellab_characters(args, signal) {
		await ready(signal);
		const key = app.key,
			revision = getKeyRevision();
		if (!key || app.keyRejected) throw new NotConnectedError();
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
