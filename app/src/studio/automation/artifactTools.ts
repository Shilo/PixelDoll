import { saveArtifact, savePicker } from '../../desktop/artifactSave.ts';
import {
	approvedExportFolder,
	recoverExportZip,
	writeExportZip
} from '../../desktop/agentExport.ts';
import { downloadFilename } from '../../lib/export/download-filename.ts';
import { sha256, stableStringify } from '../../lib/image/hash.ts';
import { playbackClips } from '../../lib/runtime/timeline.js';
import type { Engine } from '../../lib/store/manifest.ts';
import { displayMove } from '../displayMove.ts';
import {
	downloadCharacterZip,
	downloadItemZip,
	downloadMoveZip,
	downloadOutfitZip,
	exportSource,
	type CharacterZipOptions
} from '../download.svelte.ts';
import {
	buildShareMedia,
	buildSharePresentation,
	canAnimateShare,
	encodeShareMedia
} from '../shareMedia.ts';
import { doc, ui, view } from '../state.svelte.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	UUID_V4,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { deliveryOf, plain } from './delivery.ts';
import { listed, missingCoverage, savedOutfitSource } from './freeTools.ts';

type ZipDelivery = NonNullable<Parameters<typeof downloadCharacterZip>[3]>;
type ZipArtifact = Parameters<ZipDelivery>[0];
type SavedZip = Awaited<ReturnType<typeof saveArtifact>> & {
	sha256?: string;
	recovery?: boolean;
	hasNotes?: boolean;
	replayed?: boolean;
};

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
			hasNotes: artifact.hasNotes,
			...(await write(artifact))
		};
	});
	if (status === 'pending') return { data: { result: status, ...scope, ...deliveryOf('pending') } };
	if (status === 'canceled') checkAbort(signal);
	if (!delivered || (status !== 'saved' && status !== 'recovery'))
		throw new AgentError('PixelDoll could not prepare the ZIP.', 'failed');
	const { recovery: saved, ...receipt } = delivered;
	const recovery = saved ?? status === 'recovery';
	return {
		data: {
			result: recovery ? 'recovery_saved' : 'saved',
			...scope,
			...receipt,
			...deliveryOf('verified', recovery)
		}
	};
}

export const exportCharacterToDestination: ToolHandler = async (
	args,
	signal,
	_session,
	clientName
) => {
	const requestId = args.requestId as string | undefined;
	if (
		requestId !== undefined &&
		(!UUID_V4.test(requestId) || args.delivery !== 'folder' || !args.characterId)
	)
		throw new AgentError(
			'A UUID v4 requestId requires folder delivery and an explicit characterId.',
			'invalid'
		);
	const requestedEngine = args.engine as Engine | undefined;
	const outfitId = args.outfitId as string | undefined;
	const options = args.options as CharacterZipOptions | undefined;
	const grant =
		args.delivery === 'folder' ? await approvedExportFolder(requestId !== undefined) : undefined;
	const grantId = grant?.id;
	const request = requestId && {
		id: requestId.toLowerCase(),
		fingerprint: await sha256(
			stableStringify({
				characterId: args.characterId,
				engine: requestedEngine,
				outfitId,
				options: options && Object.keys(options).length ? options : undefined
			})
		)
	};
	const exportScope = (characterId: string) => ({
		characterId,
		engine: requestedEngine ?? 'generic',
		...(outfitId && { outfitId }),
		...(request && { requestId: request.id }),
		...(grant && { folder: plain(grant.name, 200) })
	});
	if (request && grantId) {
		checkAbort(signal);
		const recovered = await recoverExportZip(grantId, request);
		checkAbort(signal);
		if (recovered) {
			const { recovery, ...receipt } = recovered;
			return {
				data: {
					result: recovery ? 'recovery_saved' : 'saved',
					...exportScope(String(args.characterId)),
					...receipt,
					...deliveryOf('verified', recovery),
					...(receipt.hasNotes && !recovery && !outfitId
						? await missingCoverage(String(args.characterId))
						: {})
				}
			};
		}
	}
	const write = grantId
		? ({ filename, bytes, recovery, hasNotes }: ZipArtifact) =>
				writeExportZip(
					grantId,
					filename,
					bytes,
					signal,
					request ? { request, recovery, hasNotes } : undefined
				)
		: zipPicker(signal, clientName);
	await ready(signal);
	const characterId = String(args.characterId || doc.id);
	await listed(characterId);
	checkAbort(signal);
	const source = outfitId ? await savedOutfitSource(characterId, outfitId, signal) : undefined;
	const result = await confirmedZip(write, exportScope(characterId), signal, (deliver) =>
		outfitId && source
			? downloadOutfitZip(outfitId, {
					source,
					engine: requestedEngine,
					signal,
					deliver,
					zipOptions: options
				})
			: downloadCharacterZip(characterId, requestedEngine, signal, deliver, options)
	);
	// The ZIP notes list missing frames as text; name them here so the AI app can fix them.
	const data = result.data as Record<string, Json>;
	if (!outfitId && data.result === 'saved' && data.hasNotes)
		return { ...result, data: { ...data, ...(await missingCoverage(characterId)) } };
	return result;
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
		args.clipId === undefined
			? format === 'gif'
				? clips.find(
						(clip) => clip.kind === 'move' && canAnimateShare(availability, clip.key, direction)
					)
				: (clips.find((clip) => clip.id === 'standing' && clip.kind === 'state') ?? clips[0])
			: (clips.find((clip) => clip.key === args.clipId) ??
				clips.find((clip) => clip.id === args.clipId));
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
		data: {
			result: 'saved',
			characterId,
			format,
			clipId: clip.id,
			direction,
			scale,
			...saved,
			...deliveryOf('verified')
		}
	};
};
