// plan_import and apply_import: Studio's Import pages of New item, New move and New State, for a ZIP in the approved
// intake folder. Both read the ZIP again and check its checksum, so nothing is held between them: apply plans again against
// the character as saved now and imports only rows that are still free to import, exactly as the Import pages save them.
import { displayMessage } from '../../lib/i18n.ts';
import { errorText } from '../../lib/message.ts';
import { sha256, stableStringify } from '../../lib/image/hash.ts';
import { standingArt } from '../../lib/handmade/item.ts';
import { MAX_ZIP_BYTES } from '../../lib/store/zip.ts';
import { isDesktop } from '../../desktop/native.ts';
import {
	addHandItem,
	doc,
	importItems,
	importMoves,
	isDemo,
	moveImportBlocked,
	openingProjectId,
	store
} from '../state.svelte.ts';
import { listZipItems, zipCharacter } from '../itemImporter.svelte.ts';
import { importableMove, planZipMoves } from '../moveImporter.svelte.ts';
import { importedMotionOffer } from '../importedMotion.ts';
import { readZipFiles } from '../zipImport.ts';
import { ready } from './activity.ts';
import { artworkBasisMatches, planArtwork, type AssetArtwork } from './artworkIntake.ts';
import {
	AgentError,
	checkAbort,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';

const MAX_ROWS = 200;
const name = (text: string) => text.slice(0, 160);

function importTarget(characterId: string) {
	if (
		!characterId ||
		doc.id !== characterId ||
		openingProjectId() ||
		doc.loading ||
		doc.error ||
		!store.project ||
		isDemo()
	)
		throw new AgentError(
			'Call open_character with the requested saved, editable character before importing.',
			'not_ready'
		);
}

async function readArchiveFile(args: Record<string, unknown>, signal: AbortSignal) {
	if (!isDesktop())
		throw new AgentError('ZIP import requires the PixelDoll desktop app.', 'unsupported');
	const characterId = args.characterId as string;
	await ready(signal);
	importTarget(characterId);
	const { readAgentZip } = await import('../../desktop/agentFolder.ts');
	const { file, commit } = await readAgentZip(args.fileName as string, signal);
	if (file.size > MAX_ZIP_BYTES) throw new AgentError('Choose a ZIP no larger than 64 MB.');
	const bytes = new Uint8Array(await file.arrayBuffer());
	checkAbort(signal);
	const archiveSha256 = await sha256(bytes);
	checkAbort(signal);
	const expected = args.archiveSha256 as string | undefined;
	if (expected !== undefined && expected.toLowerCase() !== archiveSha256)
		throw new AgentError(
			'The ZIP does not match the planned checksum. Call plan_import again.',
			'not_ready'
		);
	// The character may have changed while the ZIP was read.
	importTarget(characterId);
	return { characterId, file, bytes, archiveSha256, commit };
}

async function readArchive(args: Record<string, unknown>, signal: AbortSignal) {
	const { characterId, file, archiveSha256, commit } = await readArchiveFile(args, signal);
	const imported = await readZipFiles([file]);
	checkAbort(signal);
	importTarget(characterId);
	return { characterId, imported, archiveSha256, commit };
}

async function planItems(characterId: string, imported: Parameters<typeof zipCharacter>[0]) {
	const listed = await listZipItems(characterId, zipCharacter(imported));
	return {
		...listed,
		rows: listed.entries.slice(0, MAX_ROWS).map(({ item, fit }) => ({
			id: item.id,
			name: name(item.name),
			slot: item.slot,
			fit,
			importable: fit !== 'remake'
		}))
	};
}

/** A motion row's paid redraw (add_move importedMotion): its estimate, or the facings it lacks a starting view for. */
function motionRedraw(
	rec: Awaited<ReturnType<typeof planZipMoves>>['rec'],
	row: Awaited<ReturnType<typeof planZipMoves>>['plan']['rows'][number],
	imported: Parameters<typeof planZipMoves>[1]
): Record<string, Json> {
	try {
		const offer = importedMotionOffer(rec.manifest, row, imported.project.manifest.rig.animations);
		if (!offer) return {};
		return offer.missing
			? { redrawBlocked: `No starting view facing ${offer.missing.join(', ')}.` }
			: { redrawGenerations: Math.ceil(offer.gens) };
	} catch (error) {
		return { redrawBlocked: errorText(error).slice(0, 320) };
	}
}

async function planClips(characterId: string, imported: Parameters<typeof planZipMoves>[1]) {
	const { rec, plan } = await planZipMoves(characterId, imported);
	return {
		rec,
		plan,
		rows: plan.rows.slice(0, MAX_ROWS).map((row) => ({
			id: row.id,
			kind: row.kind,
			action: row.action,
			importable: importableMove(row),
			importsAs: row.targetName ?? row.targetId,
			...(row.items.length && { items: row.items }),
			...(row.left.length && { leftOut: row.left.map(name) }),
			...(row.action === 'motion' && motionRedraw(rec, row, imported))
		}))
	};
}

async function artworkImport(
	args: Record<string, unknown>,
	signal: AbortSignal,
	ids?: string[]
): Promise<ToolResult> {
	const { characterId, bytes, archiveSha256, commit } = await readArchiveFile(args, signal);
	const artwork = await planArtwork(
		characterId,
		args.kind,
		args.artwork as AssetArtwork,
		bytes,
		archiveSha256,
		signal
	);
	const { kind, artworkRevision, facings } = artwork;
	const checkTarget = () => {
		checkAbort(signal);
		importTarget(characterId);
	};
	const checkRevision = (revision: string) => {
		checkTarget();
		if (ids && args.artworkRevision !== revision)
			throw new AgentError('The artwork plan changed. Call plan_import again.', 'not_ready');
	};
	const save = <T>(run: () => Promise<T>) =>
		commit(() => {
			checkTarget();
			return run();
		});
	const scope = { characterId, kind, archiveSha256, artworkRevision, facings };
	if (artwork.kind === 'items') {
		checkRevision(artworkRevision);
		const { slot, name } = artwork.input;
		const id = 'artwork';
		if (!ids) return { data: { ...scope, items: [{ id, name, slot, importable: true }] } };
		if (ids.length !== 1 || ids[0] !== id)
			throw new AgentError('Use the item ID from plan_import.');
		const { item, notes, worn } = await save(() =>
			addHandItem(characterId, artwork.input, standingArt(artwork.rec.manifest), checkTarget)
		);
		return {
			data: {
				...scope,
				added: [{ itemId: item.id, name: item.name, slot }],
				worn,
				notes: notes.map(displayMessage)
			}
		};
	}
	const { rec, plan } = await planZipMoves(characterId, artwork.imported);
	checkAbort(signal);
	importTarget(characterId);
	const clip = plan.rows.find(({ id }) => id === artwork.imported.clipId);
	if (
		!artworkBasisMatches(artwork.rec.manifest, rec.manifest) ||
		!plan.fit.same ||
		!clip ||
		!importableMove(clip)
	)
		throw new AgentError(
			'The character changed or cannot take this artwork. Call plan_import again.',
			'not_ready'
		);
	const revision = await sha256(
		stableStringify([artworkRevision, clip.action, clip.targetId, clip.targetName])
	);
	checkRevision(revision);
	const clipScope = { ...scope, artworkRevision: revision };
	if (!ids)
		return {
			data: {
				...clipScope,
				frames: artwork.frameCount,
				clips: [
					{
						id: clip.id,
						kind: clip.kind,
						action: clip.action,
						importsAs: clip.targetName ?? clip.targetId,
						importable: true
					}
				]
			}
		};
	if (ids.length !== 1 || ids[0] !== clip.id)
		throw new AgentError('Use the clip ID from plan_import.');
	const added = await save(() => importMoves(characterId, plan, ids, rec, checkTarget));
	return { data: { ...clipScope, added: added.map(({ id, kind }) => ({ clipId: id, kind })) } };
}

/** add_move importedMotion: a motion row of a planned ZIP, planned again against the character as saved now. */
export async function importedMotionRow(
	args: { characterId: string; fileName: string; archiveSha256: string; clipId: string },
	signal: AbortSignal
) {
	const { characterId, imported } = await readArchive(args, signal);
	const { rec, plan } = await planZipMoves(characterId, imported);
	checkAbort(signal);
	const row = plan.rows.find((candidate) => candidate.id === args.clipId);
	if (!row)
		throw new AgentError(
			`No Move or State “${args.clipId}” in this ZIP. Call plan_import again.`,
			'not_found'
		);
	if (row.action !== 'motion')
		throw new AgentError(
			importableMove(row)
				? `“${args.clipId}” imports free with apply_import.`
				: `“${args.clipId}” has no motion this character can be redrawn in.`,
			'invalid'
		);
	return { rec, row, clips: imported.project.manifest.rig.animations };
}

export const assetImportTools: Record<string, ToolHandler> = {
	async plan_import(args, signal): Promise<ToolResult> {
		if (args.artwork) return artworkImport(args, signal);
		const { characterId, imported, archiveSha256 } = await readArchive(args, signal);
		if (args.kind === 'items') {
			const { rows, entries, present, skipped } = await planItems(characterId, imported);
			checkAbort(signal);
			return {
				data: {
					characterId,
					kind: 'items',
					archiveSha256,
					items: rows,
					itemCount: entries.length,
					alreadyHere: present.slice(0, MAX_ROWS).map((item) => name(item.name)),
					unreadable: skipped,
					note: 'fit copy, refit and unfitted import free; remake needs create_item with its prompt.'
				}
			};
		}
		const { rows, plan } = await planClips(characterId, imported);
		checkAbort(signal);
		const blocked = moveImportBlocked(characterId);
		return {
			data: {
				characterId,
				kind: 'moves',
				archiveSha256,
				fit: plan.fit,
				clips: rows,
				clipCount: plan.rows.length,
				...(blocked && { blocked: errorText(blocked) }),
				note: 'add and copy import free. present is here already. motion is another body’s Move: add_move importedMotion redraws this character in it (paid).'
			}
		};
	},

	async apply_import(args, signal): Promise<ToolResult> {
		const ids = [...new Set(args.ids as string[])];
		if (args.artwork) return artworkImport(args, signal, ids);
		if (args.artworkRevision) throw new AgentError('artworkRevision requires artwork.');
		const { characterId, imported, commit } = await readArchive(args, signal);
		if (args.kind === 'items') {
			const listed = await planItems(characterId, imported);
			checkAbort(signal);
			const entries = ids.map((id) => {
				const entry = listed.entries.find((candidate) => candidate.item.id === id);
				if (!entry)
					throw new AgentError(
						`No importable item “${id}” in this ZIP for this character now. Call plan_import again.`,
						'not_found'
					);
				if (entry.fit === 'remake')
					throw new AgentError(
						`“${entry.item.name}” does not fit this body. Make it with create_item instead.`,
						'invalid'
					);
				return entry;
			});
			const result = await commit(async () => {
				checkAbort(signal);
				return importItems(characterId, listed.source, entries);
			});
			return {
				data: {
					characterId,
					kind: 'items',
					added: result.added.map((item) => ({
						itemId: item.id,
						name: name(item.name),
						slot: item.slot,
						...(item.refit && { refit: true }),
						...(item.unfitted && { unfitted: true })
					})),
					...(result.skipped.length && {
						notFitted: result.skipped.map((entry) => name(entry.item.name))
					}),
					...(result.failed.length && {
						failed: result.failed.map(({ entry, error }) => ({
							name: name(entry.item.name),
							error: errorText(error).slice(0, 320)
						}))
					}),
					...(result.notes.length && { notes: result.notes.map(displayMessage) as Json })
				}
			};
		}
		const { rec, plan } = await planClips(characterId, imported);
		checkAbort(signal);
		for (const id of ids) {
			const row = plan.rows.find((candidate) => candidate.id === id);
			if (!row || !importableMove(row))
				throw new AgentError(
					row?.action === 'present'
						? `“${id}” is already on this character.`
						: row?.action === 'motion'
							? `“${id}” is another body’s Move. Redraw this character in it with add_move importedMotion (paid).`
							: `No importable Move or State “${id}” in this ZIP for this character now. Call plan_import again.`,
					row ? 'invalid' : 'not_found'
				);
		}
		const added = await commit(async () => {
			checkAbort(signal);
			return importMoves(characterId, plan, ids, rec);
		});
		return {
			data: {
				characterId,
				kind: 'moves',
				added: added.map(({ id, kind }) => ({ clipId: id, kind }))
			}
		};
	}
};
