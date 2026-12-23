import { t } from 'whisper-i18n/svelte';
import { saveArtifact, savePicker } from '../../desktop/artifactSave.ts';
import {
	approvedExportFolder,
	recoverExportZip,
	writeExportZip,
	type ExportRequest
} from '../../desktop/agentExport.ts';
import { downloadFilename } from '../../lib/export/download-filename.ts';
import { sha256, stableStringify } from '../../lib/image/hash.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';
import { playbackClips } from '../../lib/runtime/timeline.js';
import type { Engine } from '../../lib/store/manifest.ts';
import { displayDirection } from '../displayDirection.ts';
import { displayMove } from '../displayMove.ts';
import {
	downloadCharacterZip,
	downloadItemZip,
	downloadMoveZip,
	downloadOutfitZip,
	exportSource,
	originalGenerationsArchive,
	type CharacterZipOptions
} from '../download.svelte.ts';
import { ALL_CLIPS, ALL_MOVES, ALL_STATES } from '../shareClips.ts';
import {
	ALL_DIRECTIONS,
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
	notOpenCharacter,
	UUID_V4,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { deliveryOf, plain } from './delivery.ts';
import { zipOptionsFor } from './exportOptions.ts';
import { listed, missingCoverage, savedOutfitSource } from './freeTools.ts';

type ZipDelivery = NonNullable<Parameters<typeof downloadCharacterZip>[3]>;
type ZipArtifact = Parameters<ZipDelivery>[0];
interface Artifact {
	bytes: Uint8Array;
	filename: string;
	kind: 'zip' | 'png' | 'gif';
	recovery?: boolean;
	hasNotes?: boolean;
}
type Saved = Awaited<ReturnType<typeof saveArtifact>> & {
	sha256?: string;
	recovery?: boolean;
	hasNotes?: boolean;
	replayed?: boolean;
};

/** Where a verified file goes: the approved export folder, replayable by requestId, or the save picker the user answers.
 *  `fingerprint` binds a requestId to the arguments that decide the file, so a repeated id only ever recovers that file. */
export async function destination(
	args: Record<string, unknown>,
	fingerprint: Record<string, unknown>,
	signal: AbortSignal,
	clientName: string | undefined
) {
	const requestId = args.requestId as string | undefined;
	if (requestId !== undefined && (!UUID_V4.test(requestId) || args.delivery !== 'folder'))
		throw new AgentError('A UUID v4 requestId requires folder delivery.', 'invalid');
	const picker = args.delivery === 'folder' ? undefined : savePicker();
	const grant = picker ? undefined : await approvedExportFolder();
	const request: ExportRequest | undefined = requestId
		? {
				id: requestId.toLowerCase(),
				fingerprint: await sha256(stableStringify(fingerprint))
			}
		: undefined;
	return {
		scope: {
			...(request && { requestId: request.id }),
			...(grant && { folder: plain(grant.name, 200) })
		},
		/** The file this requestId already saved, verified against its receipt, or null. */
		async recover() {
			if (!request || !grant) return null;
			checkAbort(signal);
			const recovered = await recoverExportZip(grant.id, request);
			checkAbort(signal);
			return recovered;
		},
		write: (artifact: Artifact): Promise<Saved> =>
			grant
				? writeExportZip(
						grant.id,
						artifact.filename,
						artifact.bytes,
						signal,
						request && {
							request,
							recovery: !!artifact.recovery,
							hasNotes: !!artifact.hasNotes
						}
					)
				: saveArtifact(picker!, artifact, signal, clientName)
	};
}

type Destination = Awaited<ReturnType<typeof destination>>;

export function savedResult(scope: Record<string, Json>, receipt: Saved): ToolResult {
	const { recovery, ...rest } = receipt;
	return {
		data: {
			result: recovery ? 'recovery_saved' : 'saved',
			...scope,
			...rest,
			...deliveryOf('verified', !!recovery)
		}
	};
}

/** The character a call names. A recovered file cannot say which one was open when the call named none. */
export const namedCharacter = ({ characterId }: Record<string, unknown>): Record<string, Json> =>
	characterId ? { characterId: String(characterId) } : {};

export async function confirmedZip(
	to: Destination,
	scope: Record<string, Json>,
	signal: AbortSignal,
	build: (deliver: ZipDelivery) => ReturnType<typeof downloadItemZip>
): Promise<ToolResult> {
	let delivered: Saved | undefined;
	const status = await build(async (artifact: ZipArtifact) => {
		delivered = { hasNotes: artifact.hasNotes, ...(await to.write({ ...artifact, kind: 'zip' })) };
	});
	if (status === 'pending') return { data: { result: status, ...scope, ...deliveryOf('pending') } };
	if (status === 'canceled') checkAbort(signal);
	if (!delivered || (status !== 'saved' && status !== 'recovery'))
		throw new AgentError('PixelDoll could not prepare the ZIP.', 'failed');
	return savedResult(scope, {
		...delivered,
		recovery: delivered.recovery ?? status === 'recovery'
	});
}

export const exportCharacterToDestination: ToolHandler = async (
	args,
	signal,
	_session,
	clientName
) => {
	if (args.requestId !== undefined && !args.characterId)
		throw new AgentError('A requestId requires an explicit characterId.', 'invalid');
	const requestedEngine = args.engine as Engine | undefined;
	const outfitId = args.outfitId as string | undefined;
	const options = args.options as CharacterZipOptions | undefined;
	const to = await destination(
		args,
		{
			characterId: args.characterId,
			engine: requestedEngine,
			outfitId,
			options: options && Object.keys(options).length ? options : undefined
		},
		signal,
		clientName
	);
	const exportScope = (characterId: string) => ({
		characterId,
		engine: requestedEngine ?? 'generic',
		...(outfitId && { outfitId }),
		...to.scope
	});
	const recovered = await to.recover();
	if (recovered) {
		const result = savedResult(exportScope(String(args.characterId)), recovered);
		return recovered.hasNotes && !recovered.recovery && !outfitId
			? {
					data: {
						...(result.data as Record<string, Json>),
						...(await missingCoverage(String(args.characterId)))
					}
				}
			: result;
	}
	await ready(signal);
	const characterId = String(args.characterId || doc.id);
	await listed(characterId);
	checkAbort(signal);
	const zipOptions = await zipOptionsFor(characterId, requestedEngine, options);
	checkAbort(signal);
	const source = outfitId ? await savedOutfitSource(characterId, outfitId, signal) : undefined;
	const result = await confirmedZip(to, exportScope(characterId), signal, (deliver) =>
		outfitId && source
			? downloadOutfitZip(outfitId, {
					source,
					engine: requestedEngine,
					signal,
					deliver,
					zipOptions
				})
			: downloadCharacterZip(characterId, requestedEngine, signal, deliver, zipOptions)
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
		const characterId = args.characterId as string;
		const key = kind === 'item' ? 'itemId' : 'clipId';
		const id = args[key] as string;
		const to = await destination(
			args,
			{ tool: `export_${kind}`, characterId, [key]: id },
			signal,
			clientName
		);
		const scope = { characterId, [key]: id, ...to.scope };
		const recovered = await to.recover();
		if (recovered) return savedResult(scope, recovered);
		await ready(signal);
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
		return confirmedZip(to, scope, signal, (deliver) =>
			download(id, { characterId, source, signal, deliver })
		);
	};

export const exportItemToDestination = exportScopedZip('item');
export const exportMoveToDestination = exportScopedZip('move');

/** Share's bulk choices, as the agent names them. */
const SHARE_GROUPS = {
	all: { key: ALL_CLIPS, label: 'share.allClips' },
	'all-moves': { key: ALL_MOVES, label: 'share.allMoves' },
	'all-states': { key: ALL_STATES, label: 'share.allStates' }
} as const;

export const saveShareMedia: ToolHandler = async (args, signal, _session, clientName) => {
	const format = args.format as 'png' | 'gif';
	const scale = Number(args.scale ?? 1);
	if (args.requestId !== undefined && !args.characterId)
		throw new AgentError('A requestId requires an explicit characterId.', 'invalid');
	const to = await destination(
		args,
		{
			tool: 'share_media',
			characterId: args.characterId,
			format,
			clipId: args.clipId,
			direction: args.direction,
			scale
		},
		signal,
		clientName
	);
	const recovered = await to.recover();
	if (recovered)
		return savedResult({ ...namedCharacter(args), format, scale, ...to.scope }, recovered);
	await ready(signal);
	const { id: characterId, loading } = doc;
	if (args.characterId && args.characterId !== characterId)
		throw notOpenCharacter(String(args.characterId));
	const project = view.project;
	if (!characterId || !project || loading)
		throw new AgentError('No character artwork is open.', 'not_ready');
	const availability = buildSharePresentation(project);
	const wanted = args.direction ?? ui.dir;
	const direction =
		wanted === 'all'
			? ALL_DIRECTIONS
			: (availability.directions.find((direction) => direction === wanted) ??
				(args.direction === undefined ? availability.directions[0] : undefined));
	if (!direction)
		throw new AgentError('Choose a declared direction for this character.', 'not_found');
	const group =
		typeof args.clipId === 'string' && Object.hasOwn(SHARE_GROUPS, args.clipId)
			? SHARE_GROUPS[args.clipId as keyof typeof SHARE_GROUPS]
			: undefined;
	const clips = playbackClips(project.manifest.rig.animations);
	const clip = group
		? { key: group.key, id: String(args.clipId) }
		: args.clipId === undefined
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
	// A sheet of several clips or directions leaves out the views without artwork and says which, as Share does.
	const sheet = !!group || direction === ALL_DIRECTIONS;
	if (media.empty || (!sheet && media.omitted.length))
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
		[
			project.manifest.name,
			group ? t(group.label) : displayMove(clip.key, project.manifest.rig.animations),
			direction === ALL_DIRECTIONS
				? t('stage.allDirections')
				: displayDirection(direction as DirectionName)
		],
		`.${format}`
	);
	checkAbort(signal);
	const bytes = await encodeShareMedia(media, scale, signal);
	const saved = await to.write({ bytes, filename, kind: format });
	return savedResult(
		{
			characterId,
			format,
			clipId: clip.id,
			direction: direction === ALL_DIRECTIONS ? 'all' : direction,
			scale,
			...(media.omitted.length && {
				omitted: media.omitted
					.slice(0, 20)
					.map(({ move, direction }) => ({ clipId: move, direction })),
				omittedCount: media.omitted.length
			}),
			...to.scope
		},
		saved
	);
};

/** Settings > Library > Download original generations: every raw PixelLab result still kept on this device. */
export const exportOriginalGenerations: ToolHandler = async (
	args,
	signal,
	_session,
	clientName
) => {
	const to = await destination(args, { tool: 'export_original_generations' }, signal, clientName);
	const recovered = await to.recover();
	if (recovered) return savedResult(to.scope, recovered);
	await ready(signal);
	const archive = await originalGenerationsArchive();
	checkAbort(signal);
	if (!archive)
		throw new AgentError(
			'No original images are kept for the saved characters on this device.',
			'not_found'
		);
	const saved = await to.write({ bytes: archive.bytes, filename: archive.filename, kind: 'zip' });
	return savedResult({ ...to.scope, notIncluded: archive.without }, saved);
};
