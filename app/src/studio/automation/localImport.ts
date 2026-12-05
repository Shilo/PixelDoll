import { isDesktop } from '../../desktop/native.ts';
import { sha256 } from '../../lib/image/hash.ts';
import { LocalizedError, errorText, message } from '../../lib/message.ts';
import {
	CharacterImportError,
	readCharacterZip,
	saveImportedCharacter,
	type CharacterImportState
} from '../../lib/store/import.ts';
import { MAX_ZIP_BYTES } from '../../lib/store/zip.ts';
import {
	doc,
	isDemo,
	openImport,
	openingProjectId,
	refreshProjects,
	store,
	toast,
	ui,
	type ImportKind
} from '../state.svelte.ts';
import { ready } from './activity.ts';
import { AgentError, checkAbort, type ToolHandler, type ToolResult } from './contract.ts';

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

export const inspectLocalCharacterZip: ToolHandler = async (args, signal): Promise<ToolResult> => {
	await ready(signal);
	const { readAgentZip } = await import('../../desktop/agentFolder.ts');
	const { file } = await readAgentZip(args.fileName as string, signal);
	const bytes = await readZip(file, signal);
	const archiveSha256 = await sha256(bytes);
	const standingStateId = args.standingStateId as string | undefined;
	checkAbort(signal);
	try {
		const imported = await readCharacterZip(bytes, standingStateId, [], 'inspect');
		checkAbort(signal);
		if (standingStateId && !imported.states?.length)
			throw new AgentError('This ZIP does not include a selectable PixelLab State list.');
		return {
			data: {
				archiveSha256,
				scope: 'standing-and-compatibility',
				name: imported.project.manifest.name.slice(0, 160),
				standingStateId: imported.stateId ?? null,
				states: describeStates(imported.states ?? []),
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

export const importLocalCharacter: ToolHandler = async (args, signal) => {
	if (!isDesktop())
		throw new AgentError(
			'Local character ZIP import requires the PixelDoll desktop app.',
			'unsupported'
		);
	const selection = args.selection as
		{ standingStateId: string; moveStateIds: string[]; poseStateIds: string[] } | undefined;
	const archiveSha256 = args.archiveSha256 as string | undefined;
	if ((selection || archiveSha256 !== undefined) && typeof args.fileName !== 'string')
		throw new AgentError('These options require a ZIP in the approved folder.');
	if (selection && archiveSha256 === undefined)
		throw new AgentError('Pass the archiveSha256 returned by inspect_local_character_zip.');
	if (archiveSha256 !== undefined && !/^[0-9a-f]{64}$/i.test(archiveSha256))
		throw new AgentError('archiveSha256 must be a 64-character hexadecimal checksum.');
	await ready(signal);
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
	let review;
	try {
		const bytes = await readZip(file, signal);
		if (archiveSha256 !== undefined && (await sha256(bytes)) !== archiveSha256.toLowerCase())
			throw new AgentError(
				'The ZIP does not match the inspected checksum. Inspect it again.',
				'not_ready'
			);
		checkAbort(signal);
		const imported = await readCharacterZip(
			bytes,
			selection?.standingStateId,
			selection?.moveStateIds ?? 'all',
			selection?.poseStateIds
		);
		checkAbort(signal);
		if (selection && (!imported.stateId || !imported.states?.length))
			throw new AgentError('This ZIP does not include a selectable PixelLab State list.');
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
				...describeWarnings(imported.warnings)
			};
		}
		name = imported.project.manifest.name.trim().slice(0, 60);
		const save = () => saveImportedCharacter(imported, name, () => checkAbort(signal));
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
	const libraryRefreshed = await refreshProjects();
	if (libraryRefreshed) toast(message('import.imported', { name }));
	return { data: { characterId, libraryRefreshed, ...(review && { review }) } };
};

function importTarget(characterId: string) {
	const project = store.project;
	if (
		!characterId ||
		doc.id !== characterId ||
		openingProjectId() ||
		doc.loading ||
		doc.error ||
		!project ||
		isDemo()
	)
		throw new AgentError(
			'Open the requested editable character in Studio before importing.',
			'not_ready'
		);
	if (ui.sheet)
		throw new AgentError('Close the open Studio sheet before requesting an import review.', 'busy');
	return project.manifest.name;
}

export const importToReview: ToolHandler = async (args, signal) => {
	if (!isDesktop())
		throw new AgentError('Local ZIP import requires the PixelDoll desktop app.', 'unsupported');
	const characterId = args.characterId as string;
	const kind = args.kind as ImportKind;
	await ready(signal);
	const { pickLocalReviewZip } = await import('../../desktop/localImportPicker.ts');
	checkAbort(signal);
	const file = await pickLocalReviewZip(signal, kind, importTarget(characterId));
	checkAbort(signal);
	if (!file) throw new AgentError('The ZIP selection was canceled in PixelDoll.', 'canceled');

	// The picker can stay open while Studio changes. Recheck before handing it the selected file.
	importTarget(characterId);
	openImport(kind, [file]);
	return { data: { result: 'review', characterId, kind } };
};
