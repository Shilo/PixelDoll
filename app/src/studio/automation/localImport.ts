import { isDesktop } from '../../desktop/native.ts';
import { sha256, stableStringify } from '../../lib/image/hash.ts';
import { LocalizedError, errorText, message } from '../../lib/message.ts';
import {
	CharacterImportError,
	readCharacterZip,
	saveImportedCharacter,
	scopeImportedItems,
	type CharacterImportState
} from '../../lib/store/import.ts';
import type { Manifest } from '../../lib/store/manifest.ts';
import { get, ZIP_IMPORT_RECEIPT_PREFIX } from '../../lib/store/db.ts';
import { MAX_ZIP_BYTES } from '../../lib/store/zip.ts';
import { standingImageArchive } from '../artFile.ts';
import { bodyTemplate, type BodyType } from '../characterConfig.ts';
import { refreshProjects, toast } from '../state.svelte.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	UUID_V4,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { describeDirections, withDirections } from './importDirections.ts';
import type { DirectionName, Rig } from '../../lib/rig/rig.ts';

async function readZip(file: File, signal: AbortSignal) {
	if (!/\.zip$/i.test(file.name))
		throw new LocalizedError(
			'Choose a ZIP file exported from PixelLab or PixelDoll.',
			'import.error.chooseZip'
		);
	if (file.size > MAX_ZIP_BYTES)
		throw new LocalizedError('Choose a ZIP smaller than 64 MB.', 'zip.tooLarge');
	const bytes = new Uint8Array(await file.arrayBuffer());
	checkAbort(signal);
	return bytes;
}

interface ArtworkOptions {
	name: string;
	body?: BodyType;
	view?: Rig['view'];
}

async function characterArchive(
	bytes: Uint8Array,
	artwork: ArtworkOptions | undefined,
	signal: AbortSignal
) {
	if (!artwork) return bytes;
	const name = artwork.name.trim();
	if (!name) throw new AgentError('Give the character a name in artwork.name.');
	const { standingIntakeImages } = await import('./artworkIntake.ts');
	const files = await standingIntakeImages(bytes, signal);
	const archive = await standingImageArchive(files, name, artwork.view, bodyTemplate(artwork.body));
	checkAbort(signal);
	return archive;
}

function describeStates(states: CharacterImportState[]) {
	return states.map(({ id, name, animations, movesCompatible, poseCompatible }) => ({
		id,
		name: name.slice(0, 160),
		animations,
		movesCompatible: movesCompatible ?? null,
		poseCompatible: poseCompatible ?? null
	}));
}

const describeWarnings = (warnings: string[]) => ({
	warnings: warnings.slice(0, 20).map((warning) => warning.slice(0, 320)),
	warningCount: warnings.length
});

function itemPage(manifest: Manifest, offset = 0) {
	const items = manifest.items.filter(
		(item) => item.id !== manifest.rig.baseItem && !item.variantOf
	);
	const pageSize = 50;
	return {
		items: items.slice(offset, offset + pageSize).map(({ id, name, slot }) => ({
			id,
			name: name.slice(0, 160),
			slot
		})),
		itemCount: items.length,
		nextItemOffset: offset + pageSize < items.length ? offset + pageSize : null
	};
}

export const inspectLocalCharacterZip: ToolHandler = async (args, signal): Promise<ToolResult> => {
	await ready(signal);
	const { readAgentZip } = await import('../../desktop/agentFolder.ts');
	const { file } = await readAgentZip(args.fileName as string, signal);
	const bytes = await readZip(file, signal);
	const archiveSha256 = await sha256(bytes);
	const standingStateId = args.standingStateId as string | undefined;
	const artwork = args.artwork as ArtworkOptions | undefined;
	checkAbort(signal);
	if (artwork && standingStateId)
		throw new AgentError('An artwork ZIP has no PixelLab States to select.');
	try {
		const imported = await readCharacterZip(
			await characterArchive(bytes, artwork, signal),
			standingStateId,
			[],
			'inspect'
		);
		checkAbort(signal);
		if (standingStateId && !imported.states?.length)
			throw new AgentError('This ZIP does not include a selectable PixelLab State list.');
		return {
			data: {
				archiveSha256,
				scope: 'standing-items-and-compatibility',
				name: imported.project.manifest.name.slice(0, 160),
				standingStateId: imported.stateId ?? null,
				states: describeStates(imported.states ?? []),
				...describeDirections(imported.project.manifest.rig.directions),
				...itemPage(imported.project.manifest, args.itemOffset as number | undefined),
				...describeWarnings(imported.warnings)
			}
		};
	} catch (error) {
		checkAbort(signal);
		if (!(error instanceof CharacterImportError) || !error.states.length) throw error;
		if (standingStateId && error.translation.key === 'import.error.selectedState')
			throw new AgentError('The ZIP does not contain that standing State ID.', 'not_found');
		// A different standing State may work even when the archive's default cannot be read.
		return {
			data: {
				archiveSha256,
				scope: 'standing-and-compatibility',
				standingStateId: error.stateId ?? null,
				states: describeStates(error.states),
				reviewError: error.message.slice(0, 320)
			}
		};
	}
};

interface ImportReplay {
	requestId: string;
	key: string;
	fingerprint: string;
}

interface SavedImport {
	fingerprint: string;
	characterId: string;
	review: Json;
}

async function existingImport(
	replay: ImportReplay,
	signal: AbortSignal
): Promise<SavedImport | undefined> {
	const receipt = await get<SavedImport>('projects', replay.key);
	checkAbort(signal);
	if (
		receipt !== undefined &&
		(receipt?.fingerprint !== replay.fingerprint || typeof receipt.characterId !== 'string')
	)
		throw new AgentError('This requestId is already bound to another ZIP import.');
	return receipt;
}

async function replayResult(
	replay: ImportReplay,
	saved: SavedImport,
	signal: AbortSignal
): Promise<ToolResult> {
	const character = await get('projects', saved.characterId);
	checkAbort(signal);
	if (!character)
		throw new AgentError(
			'This import completed, but its character is no longer in the library. Restore it or use a new requestId to import another copy.',
			'not_found'
		);
	return {
		data: {
			requestId: replay.requestId,
			replayed: true,
			characterId: saved.characterId,
			review: saved.review,
			libraryRefreshed: await refreshProjects()
		}
	};
}

export const importLocalCharacter: ToolHandler = async (args, signal) => {
	if (!isDesktop())
		throw new AgentError(
			'Local character ZIP import requires the PixelDoll desktop app.',
			'unsupported'
		);
	const requestId = typeof args.requestId === 'string' ? args.requestId.toLowerCase() : undefined;
	const locks = globalThis.navigator?.locks;
	if (!requestId || !UUID_V4.test(requestId) || !locks) return importCharacter(args, signal);
	try {
		return await locks.request(ZIP_IMPORT_RECEIPT_PREFIX + requestId, { signal }, () =>
			importCharacter(args, signal)
		);
	} catch (error) {
		checkAbort(signal);
		throw error;
	}
};

async function importCharacter(
	args: Record<string, unknown>,
	signal: AbortSignal
): Promise<ToolResult> {
	const selection = args.selection as
		{ standingStateId: string; moveStateIds: string[]; poseStateIds: string[] } | undefined;
	const itemIds = args.itemIds as string[] | undefined;
	const directions = args.directions as DirectionName[] | undefined;
	const mirrored = args.mirrored as DirectionName[] | undefined;
	const archiveSha256 = args.archiveSha256 as string | undefined;
	const artwork = args.artwork as ArtworkOptions | undefined;
	const requestId = (args.requestId as string | undefined)?.toLowerCase();
	if (requestId !== undefined && (!UUID_V4.test(requestId) || !archiveSha256 || !args.fileName))
		throw new AgentError(
			'A replayable ZIP import requires a UUID v4 requestId, fileName and archiveSha256.'
		);
	if (
		(selection || itemIds || directions || mirrored || artwork || archiveSha256 !== undefined) &&
		typeof args.fileName !== 'string'
	)
		throw new AgentError('These options require a ZIP in the approved folder.');
	if ((selection || itemIds || directions || mirrored || artwork) && archiveSha256 === undefined)
		throw new AgentError('Pass the archiveSha256 returned by inspect_local_character_zip.');
	if (artwork && (selection || itemIds))
		throw new AgentError('An artwork ZIP has no PixelLab States or Wardrobe items to select.');
	if (archiveSha256 !== undefined && !/^[0-9a-f]{64}$/i.test(archiveSha256))
		throw new AgentError('archiveSha256 must be a 64-character hexadecimal checksum.');
	const replay =
		requestId === undefined
			? undefined
			: {
					requestId,
					key: ZIP_IMPORT_RECEIPT_PREFIX + requestId,
					fingerprint: await sha256(
						stableStringify({
							fileName: args.fileName,
							archiveSha256: archiveSha256?.toLowerCase(),
							selection,
							itemIds,
							directions,
							mirrored,
							artwork
						})
					)
				};
	await ready(signal);
	if (replay) {
		const saved = await existingImport(replay, signal);
		if (saved) return replayResult(replay, saved, signal);
	}
	const folderZip =
		typeof args.fileName === 'string'
			? await (await import('../../desktop/agentFolder.ts')).readAgentZip(args.fileName, signal)
			: undefined;
	const file =
		folderZip?.file ??
		(await (await import('../../desktop/localImportPicker.ts')).pickLocalCharacterZip(signal));
	checkAbort(signal);
	if (!file) throw new AgentError('The ZIP selection was canceled in PixelDoll.', 'canceled');

	let characterId: string;
	let name: string;
	let review: Json | undefined;
	let repeated: SavedImport | undefined;
	try {
		const bytes = await readZip(file, signal);
		if (archiveSha256 !== undefined && (await sha256(bytes)) !== archiveSha256.toLowerCase())
			throw new AgentError(
				'The ZIP does not match the inspected checksum. Inspect it again.',
				'not_ready'
			);
		checkAbort(signal);
		let imported = await readCharacterZip(
			await characterArchive(bytes, artwork, signal),
			selection?.standingStateId,
			selection?.moveStateIds ?? 'all',
			selection?.poseStateIds
		);
		checkAbort(signal);
		if (selection && (!imported.stateId || !imported.states?.length))
			throw new AgentError('This ZIP does not include a selectable PixelLab State list.');
		if (itemIds) {
			const { items, rig } = imported.project.manifest;
			const available = new Set(
				items.filter((item) => item.id !== rig.baseItem && !item.variantOf).map(({ id }) => id)
			);
			const missing = itemIds.find((id) => !available.has(id));
			if (missing !== undefined)
				throw new AgentError(
					`No selectable Wardrobe item with ID “${missing}” in this import.`,
					'not_found'
				);
			const scoped = await scopeImportedItems(imported, itemIds);
			checkAbort(signal);
			if (!scoped)
				throw new AgentError(
					'This item selection could not preserve the character and its fitting data.'
				);
			imported = scoped;
		}
		const chosen = await withDirections(imported, directions, mirrored);
		checkAbort(signal);
		imported = chosen.imported;
		if (folderZip) {
			const clips = imported.project.manifest.rig.animations;
			review = {
				standingStateId: imported.stateId ?? null,
				clips: clips.slice(0, 100).map(({ id, name, kind }) => ({
					id,
					name: (name ?? id).slice(0, 160),
					kind: kind ?? 'move'
				})),
				clipCount: clips.length,
				...describeDirections(imported.project.manifest.rig.directions),
				...(chosen.leftOutClips.length && { leftOutClips: chosen.leftOutClips }),
				...itemPage(imported.project.manifest),
				...describeWarnings(imported.warnings)
			};
		}
		name = imported.project.manifest.name.trim().slice(0, 60);
		const save = async () => {
			if (replay) {
				repeated = await existingImport(replay, signal);
				if (repeated) return repeated.characterId;
			}
			return saveImportedCharacter(
				imported,
				name,
				() => checkAbort(signal),
				replay && { key: replay.key, fingerprint: replay.fingerprint, review }
			);
		};
		characterId = folderZip ? await folderZip.commit(save) : await save();
	} catch (error) {
		checkAbort(signal);
		if (error instanceof AgentError) throw error;
		if (
			selection &&
			error instanceof CharacterImportError &&
			[
				'import.poseMismatch',
				'import.error.stateMismatch',
				'import.error.selectedState',
				'import.error.selectedMoves',
				'import.error.fixState',
				'import.error.stateMetadata'
			].includes(error.translation.key)
		)
			throw new AgentError(
				`Inspect the ZIP with the chosen standingStateId and revise the selection. ${error.message.slice(0, 320)}`
			);
		toast(
			error instanceof LocalizedError
				? error.translation
				: message('state.couldNotSaveReason', { reason: errorText(error) }),
			{ tone: 'danger', report: false }
		);
		throw error;
	}
	if (replay && repeated) return replayResult(replay, repeated, signal);
	const libraryRefreshed = await refreshProjects();
	if (libraryRefreshed) toast(message('import.imported', { name }));
	return {
		data: {
			characterId,
			libraryRefreshed,
			...(review && { review }),
			...(replay && { requestId: replay.requestId, replayed: false })
		}
	};
}
