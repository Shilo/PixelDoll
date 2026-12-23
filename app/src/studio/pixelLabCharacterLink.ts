import { lazy } from '../lib/lazy.ts';
import { LocalizedError } from '../lib/message.ts';
import { characterId, downloadCharacter } from '../lib/pixellab/library.ts';
import { api, ApiError } from '../lib/pixellab/client.ts';
import { routes } from '../lib/pixellab/routes.ts';
import { skeletonCatalogs } from '../lib/pixellab/motionCatalog.ts';
import * as db from '../lib/store/db.ts';
import type { DirectionName, Manifest, Project } from '../lib/store/manifest.ts';
import type { StoredProject } from '../lib/store/project.ts';
import { stableStringify } from '../lib/image/hash.ts';
import { DIRECTIONS, humanoidBody } from '../lib/rig/rig.ts';
import { registrationOffsets } from './equipmentZip.ts';
import { moveReferenceView } from './moveSource.ts';

function standingVersion(manifest: Manifest) {
	const { cell, directions, sideFacingAngle } = manifest.rig;
	return stableStringify([
		cell,
		sideFacingAngle,
		directions.map(({ id, mirrorOf }) => [id, mirrorOf, moveReferenceView(manifest, {}, id)?.image])
	]);
}

async function readPixelLabStanding(id: string, signal: AbortSignal) {
	const bytes = await downloadCharacter(id, signal);
	const { readCharacterZip } = await lazy(() => import('../lib/store/import.ts'));
	return readCharacterZip(bytes, id, []);
}

export type ManagedMoveAccess = {
	source: 'managed' | 'standalone';
	templateDirections: DirectionName[];
	bodyTemplate?: string;
	skeletonBody?: string;
	actionTemplateDirections?: DirectionName[];
	templateCell?: { w: number; h: number };
	templateError?: unknown;
};

/** Account access also supports described motion. Templates additionally need a qualified rig and matching views. */
export async function managedMoveAccess(
	key: string,
	character: StoredProject['character'],
	project: Project,
	signal: AbortSignal
): Promise<ManagedMoveAccess> {
	const id = character?.id;
	if (!id) return { source: 'standalone', templateDirections: [] };
	let detail: {
		id: string;
		status?: string;
		template_id?: string;
		size?: { width: number; height: number };
		rotation_urls?: Partial<Record<DirectionName, string | null>> | null;
	};
	try {
		detail = await api(key, 'GET', routes.getCharacter(id).path, undefined, signal);
	} catch (error) {
		if (error instanceof ApiError && (error.status === 403 || error.status === 404))
			return { source: 'standalone', templateDirections: [] };
		throw error;
	}
	const { rig } = project.manifest;
	let templateDirections =
		typeof detail?.id === 'string' &&
		detail.id.toLowerCase() === id.toLowerCase() &&
		(detail.status ?? 'completed') === 'completed'
			? DIRECTIONS.filter((direction) => {
					const url = detail.rotation_urls?.[direction];
					return typeof url === 'string' && !!url.trim();
				})
			: [];
	if (character.verifyStanding && templateDirections.length) {
		try {
			const source = await readPixelLabStanding(id, signal);
			const sameId = source.extra.character?.id.toLowerCase() === id.toLowerCase();
			templateDirections = templateDirections.filter((direction) => {
				if (!sameId || !rig.directions.some(({ id, mirrorOf }) => id === direction && !mirrorOf))
					return false;
				const offsets = registrationOffsets(source.project, project, [direction]);
				return !!offsets && (offsets[direction] ?? 0) === (rig.artOffset?.[direction] ?? 0);
			});
		} catch (error) {
			if (signal.aborted) throw error;
			return { source: 'managed', templateDirections: [], templateError: error };
		}
	}
	return {
		source: 'managed',
		bodyTemplate: detail.template_id,
		skeletonBody:
			detail.template_id && Object.hasOwn(skeletonCatalogs, detail.template_id)
				? detail.template_id
				: undefined,
		templateDirections:
			detail.template_id && Object.hasOwn(skeletonCatalogs, detail.template_id)
				? templateDirections
				: [],
		actionTemplateDirections: templateDirections,
		templateCell: detail.size ? { w: detail.size.width, h: detail.size.height } : undefined
	};
}

/** Link the original PixelLab artwork to this project without importing any files into the library. */
export async function linkPixelLabCharacter(
	projectId: string,
	project: Project,
	value: string,
	{
		expectedId,
		signal,
		assertAvailable
	}: {
		expectedId?: string;
		signal: AbortSignal;
		assertAvailable: () => void;
	}
) {
	assertAvailable();
	let id: string;
	try {
		id = characterId(value);
	} catch {
		throw new LocalizedError(
			'Enter a PixelLab character ID or creator link.',
			'moveSheet.templateLinkInvalid'
		);
	}
	const version = standingVersion(project.manifest);
	const source = await readPixelLabStanding(id, signal);
	const character = source.extra.character;
	const artOffset = registrationOffsets(source.project, project);
	// PixelLab names an animal's body. Without it the character reads as a person: its moves then buy joint checks that fit
	// only a humanoid. A mannequin can also be the import's guess for an unnamed body, so it changes nothing.
	const { template } = source.project.manifest.rig;
	const animal = template && !humanoidBody({ template }) ? { template } : {};
	if (!artOffset || character?.id.toLowerCase() !== id.toLowerCase())
		throw new LocalizedError(
			'The standing views don’t match. Check that you used the link for the original character and pose.',
			'moveSheet.templateLinkMismatch'
		);
	await db.updateCharacter<StoredProject>(projectId, new Map(), (current) => {
		signal.throwIfAborted();
		assertAvailable();
		if (
			!current ||
			(current.character?.id || undefined) !== expectedId ||
			standingVersion(current.manifest) !== version
		)
			throw new LocalizedError(
				'The character changed while the link was being checked. Reopen Set up character and try again.',
				'moveSheet.templateLinkChanged'
			);
		if (Object.keys(current.moveReviews ?? {}).length)
			throw new LocalizedError(
				'Finish pending move reviews before changing the PixelLab link.',
				'setup.pixelLabLinkReview'
			);
		return {
			...current,
			savedAt: new Date().toISOString(),
			character: { id: character.id, looks: current.character?.looks || character.looks },
			manifest: { ...current.manifest, rig: { ...current.manifest.rig, ...animal, artOffset } }
		};
	});
}
