import { saveArtifact, savePicker } from '../../desktop/artifactSave.ts';
import { approvedExportFolder, writeExportZip } from '../../desktop/agentExport.ts';
import { downloadFilename } from '../../lib/export/download-filename.ts';
import { playbackClips } from '../../lib/runtime/timeline.js';
import type { Engine } from '../../lib/store/manifest.ts';
import { displayMove } from '../displayMove.ts';
import {
	downloadCharacterZip,
	downloadItemZip,
	downloadMoveZip,
	downloadOutfitZip,
	exportSource
} from '../download.svelte.ts';
import {
	buildShareMedia,
	buildSharePresentation,
	canAnimateShare,
	encodeShareMedia
} from '../shareMedia.ts';
import { doc, ui, view } from '../state.svelte.ts';
import { ready } from './activity.ts';
import { AgentError, checkAbort, type ToolHandler, type ToolResult } from './contract.ts';
import { listed, savedOutfitSource } from './freeTools.ts';

type ZipDelivery = NonNullable<Parameters<typeof downloadCharacterZip>[3]>;
type ZipArtifact = Parameters<ZipDelivery>[0];
type SavedZip = Awaited<ReturnType<typeof saveArtifact>> & { sha256?: string };

function zipPicker(signal: AbortSignal, clientName?: string) {
	const picker = savePicker();
	return (artifact: ZipArtifact) =>
		saveArtifact(picker, { ...artifact, kind: 'zip' }, signal, clientName);
}

async function confirmedZip(
	write: (artifact: ZipArtifact) => Promise<SavedZip>,
	scope: Record<string, string>,
	signal: AbortSignal,
	build: (deliver: ZipDelivery) => ReturnType<typeof downloadItemZip>
): Promise<ToolResult> {
	let delivered: (SavedZip & { hasNotes: boolean }) | undefined;
	const status = await build(async (artifact) => {
		delivered = {
			...(await write(artifact)),
			hasNotes: artifact.hasNotes
		};
	});
	if (status === 'pending') return { data: { result: status, ...scope } };
	if (status === 'canceled') checkAbort(signal);
	if (!delivered || (status !== 'saved' && status !== 'recovery'))
		throw new AgentError('PixelDoll could not prepare the ZIP.', 'failed');
	return {
		data: {
			result: status === 'recovery' ? 'recovery_saved' : 'saved',
			...scope,
			...delivered
		}
	};
}

export const exportCharacterToDestination: ToolHandler = async (
	args,
	signal,
	_session,
	clientName
) => {
	const grantId = args.delivery === 'folder' ? await approvedExportFolder() : undefined;
	const write = grantId
		? ({ filename, bytes }: ZipArtifact) => writeExportZip(grantId, filename, bytes, signal)
		: zipPicker(signal, clientName);
	await ready(signal);
	const characterId = String(args.characterId || doc.id);
	await listed(characterId);
	checkAbort(signal);
	const requestedEngine = args.engine as Engine | undefined;
	const outfitId = args.outfitId as string | undefined;
	const source = outfitId ? await savedOutfitSource(characterId, outfitId, signal) : undefined;
	return confirmedZip(
		write,
		{ characterId, engine: requestedEngine ?? 'generic', ...(outfitId && { outfitId }) },
		signal,
		(deliver) =>
			outfitId && source
				? downloadOutfitZip(outfitId, { source, engine: requestedEngine, signal, deliver })
				: downloadCharacterZip(characterId, requestedEngine, signal, deliver)
	);
};

const exportScopedZip =
	(kind: 'item' | 'move'): ToolHandler =>
	async (args, signal, _session, clientName) => {
		const write = zipPicker(signal, clientName);
		await ready(signal);
		const characterId = args.characterId as string;
		const key = kind === 'item' ? 'itemId' : 'clipId';
		const id = args[key] as string;
		await listed(characterId);
		checkAbort(signal);
		const source = await exportSource(characterId);
		checkAbort(signal);

		const manifest = source.project.manifest;
		const exists =
			kind === 'item'
				? id !== manifest.rig.baseItem &&
					manifest.items.some(
						(item) => item.id === id && !item.variantOf && item.status === 'accepted'
					)
				: manifest.rig.animations.some((clip) => clip.id === id);
		if (!exists)
			throw new AgentError(
				`No matching saved ${kind === 'move' ? 'Move or State' : 'item'} on this character.`,
				'not_found'
			);

		const download = kind === 'item' ? downloadItemZip : downloadMoveZip;
		return confirmedZip(write, { characterId, [key]: id }, signal, (deliver) =>
			download(id, { characterId, source, signal, deliver })
		);
	};

export const exportItemToPicker = exportScopedZip('item');
export const exportMoveToPicker = exportScopedZip('move');

export const saveShareMedia: ToolHandler = async (args, signal, _session, clientName) => {
	const picker = savePicker();
	await ready(signal);
	const { id: characterId, loading } = doc;
	if (args.characterId && args.characterId !== characterId)
		throw new AgentError(
			'Open this character in Studio before requesting Share artwork.',
			'not_ready'
		);
	const project = view.project;
	if (!characterId || !project || loading)
		throw new AgentError('No character artwork is open.', 'not_ready');
	const format = args.format as 'png' | 'gif';
	const scale = Number(args.scale ?? 1);
	const availability = buildSharePresentation(project);
	const direction =
		availability.directions.find((direction) => direction === (args.direction ?? ui.dir)) ??
		(args.direction === undefined ? availability.directions[0] : undefined);
	if (!direction)
		throw new AgentError('Choose a declared direction for this character.', 'not_found');
	const clips = playbackClips(project.manifest.rig.animations);
	const clip =
		args.move === undefined
			? format === 'gif'
				? clips.find(
						(clip) => clip.kind === 'move' && canAnimateShare(availability, clip.key, direction)
					)
				: (clips.find((clip) => clip.id === 'standing' && clip.kind === 'state') ?? clips[0])
			: (clips.find((clip) => clip.key === args.move) ??
				clips.find((clip) => clip.id === args.move));
	if (!clip)
		throw new AgentError(
			'No matching State or Move is available. Inspect the open character for its playback clips.',
			'not_found'
		);
	const media = buildShareMedia(availability, view.items, clip.key, direction, format === 'gif');
	if (media.empty || media.omitted.length)
		throw new AgentError(
			'The selected clip has no visible artwork in this direction.',
			'not_ready'
		);
	if (media.extension !== format)
		throw new AgentError(
			'A GIF needs two renderable moments. Choose an animated Move or request a PNG.',
			'not_ready'
		);
	const filename = downloadFilename(
		[project.manifest.name, displayMove(clip.key, project.manifest.rig.animations), direction],
		`.${format}`
	);
	checkAbort(signal);
	const bytes = await encodeShareMedia(media, scale, signal);
	const saved = await saveArtifact(picker, { bytes, filename, kind: format }, signal, clientName);
	return {
		data: { result: 'saved', characterId, format, move: clip.id, direction, scale, ...saved }
	};
};
