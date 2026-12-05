import { isDesktop } from '../../desktop/native.ts';
import { LocalizedError, errorText, message } from '../../lib/message.ts';
import { readCharacterZip, saveImportedCharacter } from '../../lib/store/import.ts';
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
import { AgentError, checkAbort, type ToolHandler } from './contract.ts';

export const importLocalCharacter: ToolHandler = async (args, signal) => {
	if (!isDesktop())
		throw new AgentError(
			'Local character ZIP import requires the PixelDoll desktop app.',
			'unsupported'
		);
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
	try {
		if (!/\.zip$/i.test(file.name))
			throw new LocalizedError(
				'Choose a ZIP file exported from PixelLab or PixelDoll.',
				'import.error.chooseZip'
			);
		if (file.size > MAX_ZIP_BYTES)
			throw new LocalizedError('Choose a ZIP smaller than 64 MB.', 'zip.tooLarge');
		const bytes = new Uint8Array(await file.arrayBuffer());
		checkAbort(signal);
		const imported = await readCharacterZip(bytes, undefined, 'all');
		checkAbort(signal);
		name = imported.project.manifest.name.trim().slice(0, 60);
		const save = () => saveImportedCharacter(imported, name, () => checkAbort(signal));
		characterId = folderZip ? await folderZip.commit(save) : await save();
	} catch (error) {
		checkAbort(signal);
		if (error instanceof AgentError) throw error;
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
	return { data: { characterId, libraryRefreshed } };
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
