import { prepareRigSetupLooks } from '../lib/items/variations.ts';
import { sha256, stableStringify } from '../lib/image/hash.ts';
import { bytesToBase64, type Img } from '../lib/image/png.ts';
import { encodePngBytes } from '../lib/image/pngraw.ts';
import { LocalizedError } from '../lib/message.ts';
import { png, routes } from '../lib/pixellab/routes.ts';
import { skeletonCatalogs } from '../lib/pixellab/motionCatalog.ts';
import { DIRECTIONS } from '../lib/rig/rig.ts';
import { opaqueBox } from '../lib/rig/normalize.ts';
import * as db from '../lib/store/db.ts';
import type { DirectionName, Project, Provenance } from '../lib/store/manifest.ts';
import { loadProject, type StoredProject } from '../lib/store/project.ts';
import { queue } from '../lib/pixellab/queue.ts';
import { characterLooks } from './appearanceDescription.ts';
import { moveReferenceView } from './moveSource.ts';
import { managedMoveAccess } from './pixelLabCharacterLink.ts';
import { registrableRig } from './movePricing.ts';

const cardinals = ['south', 'east', 'north', 'west'] as const;

export interface MoveRegistrationApproval {
	input: string;
	moveGens: number;
	scope: string;
	seed: number;
}

export async function standingRegistrationSeed(projectId: string, input: string) {
	return parseInt((await sha256(stableStringify([projectId, input]))).slice(0, 8), 16) & 0x7fffffff;
}

export function standingRegistrationPlan(
	rec: StoredProject,
	project: Project,
	targets: readonly DirectionName[]
) {
	const { manifest, images } = project;
	const { rig } = manifest;
	const looks = characterLooks(rec);
	const body = rig.template ?? 'mannequin';
	if (
		!looks ||
		(!Object.hasOwn(skeletonCatalogs, body) && body !== 'custom') ||
		!registrableRig({ ...rig, template: undefined }, targets) ||
		manifest.items.find(({ id }) => id === rig.baseItem)?.layers.length !== 1 ||
		Object.keys(rec.moveReviews ?? {}).length
	)
		return;
	const standingHash = (direction: DirectionName) =>
		moveReferenceView(manifest, {}, direction)?.image ??
		(!targets.includes(direction) ? rig.rest?.[direction]?.image : undefined);
	const views = new Map<DirectionName, Img>();
	for (const direction of DIRECTIONS) {
		const hash = standingHash(direction);
		const image = hash && images.get(hash);
		if (image && image.w === rig.cell.w && image.h === rig.cell.h && opaqueBox(image))
			views.set(direction, image);
	}
	if (!cardinals.every((direction) => views.has(direction))) return;
	if (views.size !== 8)
		for (const direction of views.keys())
			if (!cardinals.some((cardinal) => cardinal === direction)) views.delete(direction);
	if (targets.some((direction) => !views.has(direction))) return;
	const requestInput = stableStringify([
		looks,
		rig.view,
		body,
		[...views.keys()].map(standingHash)
	]);
	return {
		views,
		looks,
		view: rig.view,
		body,
		requestInput,
		input: stableStringify([requestInput, targets])
	};
}

export async function standingRegistrationRequest(
	views: ReadonlyMap<DirectionName, Img>,
	looks: string,
	view: Project['manifest']['rig']['view'],
	seed: number,
	body = 'mannequin'
) {
	const encoded = new Map(
		await Promise.all(
			DIRECTIONS.filter((direction) => views.has(direction)).map(
				async (direction) =>
					[direction, png(bytesToBase64(await encodePngBytes(views.get(direction)!)))] as const
			)
		)
	);
	const reference_image = encoded.get('south');
	if (!reference_image) throw new Error('Missing south standing registration artwork.');
	encoded.delete('south');
	return routes.createCharacterV3({
		description: looks.trim(),
		reference_image,
		direction_images: Object.fromEntries(encoded),
		n_directions: views.size === 8 ? 8 : 4,
		view,
		template_id: body,
		no_background: true,
		seed
	});
}

export const registrationChanged = () =>
	new LocalizedError(
		'The character or estimate changed. Open New move to review the estimate again.',
		'moveSheet.templateAccessChanged'
	);

export function registerForMove(
	projectId: string,
	input: string,
	targets: readonly DirectionName[],
	buy: (plan: NonNullable<ReturnType<typeof standingRegistrationPlan>>) => Promise<{
		id: string;
		record: Provenance;
	}>
) {
	const register = async () => {
		const { rec, project } = await loadProject(projectId);
		if (rec.character?.id) return;
		const plan = standingRegistrationPlan(rec, project, targets);
		if (!plan || plan.input !== input) throw registrationChanged();
		const { id, record } = await buy(plan);
		const key = queue.key;
		const character = { id, looks: plan.looks, verifyStanding: true as const };
		const { artOffset: _, ...rig } = rec.manifest.rig;
		const updated = { ...rec, character, manifest: { ...rec.manifest, rig } };
		const access = await managedMoveAccess(
			key,
			character,
			{ ...project, manifest: updated.manifest },
			AbortSignal.timeout(120_000)
		);
		if (access.templateError) throw access.templateError;
		if (
			access.bodyTemplate !== plan.body ||
			targets.some((direction) => !access.actionTemplateDirections?.includes(direction))
		)
			throw new LocalizedError(
				'PixelLab could not verify the registered standing views. The template move has not started.',
				'moveSheet.registrationUnverified'
			);
		const refreshLooks = await prepareRigSetupLooks(rec, updated);
		await db.updateCharacter<StoredProject>(projectId, new Map(), (current) => {
			if (
				!current ||
				current.character?.id ||
				standingRegistrationPlan(current, { ...project, manifest: current.manifest }, targets)
					?.input !== input
			)
				throw registrationChanged();
			const { artOffset: _, ...rig } = current.manifest.rig;
			current.manifest = { ...current.manifest, rig };
			current.character = character;
			current.savedAt = new Date().toISOString();
			current.manifest.items.find(({ id }) => id === rig.baseItem)?.provenance.push(record);
			refreshLooks(current);
			return current;
		});
	};
	const locks = globalThis.navigator?.locks;
	return locks
		? locks.request(`pixeldoll:standing-registration:${projectId}`, register)
		: register();
}
