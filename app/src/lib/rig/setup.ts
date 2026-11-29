// Turn frozen imported artwork into the same rig contract used by creation, without repainting its existing layers.
import { cellImg } from '../compose/compose.ts';
import {
	DIRECTIONS,
	DEFAULT_MOVE,
	cellHash,
	cellKey,
	matchesStanding,
	type ClipSource,
	type DirectionName,
	type Keypoint,
	type Rig,
	type RigAnimation,
	type Sha256
} from './rig.ts';
import { HEADROOM_MIN, anchorTracks, type Built } from './freeze.ts';
import { clipQa } from './clips.ts';
import { fixedFacingLocomotion, importedPoseIssues } from './pose-review.ts';
import { opaqueBox } from './normalize.ts';
import { fromApi, hasAll } from './poses.ts';
import { flipH, mirrorPartner } from './mirror.ts';
import { flipSkeleton, type Skeleton } from './skeleton.ts';
import type { Img } from '../image/png.ts';
import type { Layer, Project, Provenance } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { LocalizedError, type Message } from '../message.ts';

export interface SetupPlan {
	restAnim: string;
	fixedRest: boolean;
	rest: Partial<Record<DirectionName, Img>>;
	registrationDirections: 4 | 8;
	frames: Map<Sha256, Img>;
	/** Moves with an empty body frame: left without poses (rigQa.redo) and not measured. */
	skipped: string[];
	gens: number;
	warnings: string[];
	/** The rig already holds its poses (rigReady without a registration): setup only registers the standing views again and
	 *  keeps every pose, anchor and skeleton, so it measures nothing. */
	reconnect: boolean;
}
export const STATE_CAPTURE_MODE = 'state-capture';

/** The source record for artwork whose joints were measured without changing its pixels. */
export function importedClipSource(
	reference: Sha256,
	poses: Keypoint[][],
	provenance: number[],
	isRest = false
): ClipSource {
	return {
		route: 'import',
		reference,
		keypoints: poses,
		measured: poses,
		motion: isRest ? 'imported-rest' : 'estimated:frozen-import',
		provenance
	};
}

/** Moves and views kept as drawn without poses because a frame had no valid joints, marked to make again (rigQa.redo): a
 *  move id when rig setup skipped the whole move, or "move/direction" for one view kept without fitting items. */
export const setupRedoMoves = (rec?: Pick<StoredProject, 'rigQa'> | null): string[] => {
	const redo = (rec?.rigQa as { redo?: unknown } | undefined)?.redo;
	return Array.isArray(redo) ? redo.filter((id): id is string => typeof id === 'string') : [];
};
/** A view kept without poses: listed in rigQa.redo (by move or by view) and without poses. Equipment is not fitted there
 *  yet; an imported character that was never set up is never listed, so it still needs setup. */
export const unposedView = (
	redo: readonly string[],
	anim: Pick<RigAnimation, 'id' | 'sources'>,
	dir: DirectionName
) => !anim.sources?.[dir] && (redo.includes(anim.id) || redo.includes(`${anim.id}/${dir}`));
/** rigQa.redo after a move was saved as `anim`: its `unposed` views are listed, and an entry leaves the list once its view
 *  has poses again (the whole-move entry once every drawn view of the move with frames, `views`, has them). */
export const redoAfterSave = (
	redo: readonly string[],
	anim: Pick<RigAnimation, 'id' | 'sources'>,
	views: readonly DirectionName[],
	unposed: readonly DirectionName[] = []
): string[] => [
	...new Set([
		...redo.filter(
			(entry) =>
				!(entry === anim.id
					? views.every((dir) => anim.sources?.[dir])
					: views.some((dir) => entry === `${anim.id}/${dir}` && anim.sources?.[dir]))
		),
		...unposed.map((dir) => `${anim.id}/${dir}`)
	])
];

export function rigReady(
	rec?:
		(Pick<StoredProject, 'manifest' | 'character'> & Partial<Pick<StoredProject, 'rigQa'>>) | null,
	requireRegistration = true
): boolean {
	const r = rec?.manifest.rig;
	if (!r || (requireRegistration && (!rec.character?.id || !rec.character.looks?.trim())))
		return false;
	const base = rec.manifest.items.find((i) => i.id === r.baseItem)?.layers[0],
		redo = setupRedoMoves(rec);
	return (
		!!base &&
		r.directions.every((d) => d.mirrorOf || hasAll(r.rest?.[d.id]?.keypoints)) &&
		r.animations.every((a) => {
			if (a.kind === 'state' && a.id !== DEFAULT_MOVE) return true;
			return r.directions.every((d) => {
				if (d.mirrorOf || !base.cells?.[a.id]?.[d.id]?.some(Boolean)) return true;
				// A view kept without poses waits to be made again; the rest of the rig is ready without it.
				if (unposedView(redo, a, d.id)) return true;
				if (matchesStanding(r, a, d.id, base.cells?.[a.id]?.[d.id]?.[0])) return true;
				const poses = a.sources?.[d.id]?.keypoints;
				return poses?.length === a.cells && poses.every(hasAll);
			});
		})
	);
}

/** The move whose first frame stands in for a drawn view's missing saved original. */
export const setupRestAnimation = (rig: Pick<Rig, 'animations'>, restAnim?: string) =>
	restAnim
		? rig.animations.find((a) => a.id === restAnim)
		: (rig.animations.find((a) => /^(default|rest|idle|standing)$/.test(a.id)) ??
			rig.animations[0]);
/** The stored frames setup measures, by hash: each drawn view's saved original (else its standing frame) and every frame
 *  of every move in the drawn views. setupPlan checks the pixels too; identical frames are measured once. */
export function setupFrameHashes(
	rig: Pick<Rig, 'animations' | 'directions' | 'rest'>,
	layer: Pick<Layer, 'cells'> | undefined,
	restAnim?: string
): Set<string> {
	const standing = setupRestAnimation(rig, restAnim);
	const hashes = new Set<string>();
	for (const { id, mirrorOf } of rig.directions) {
		if (mirrorOf) continue;
		const rest = rig.rest?.[id]?.image ?? (standing && layer?.cells?.[standing.id]?.[id]?.[0]);
		if (rest) hashes.add(rest);
		for (const a of rig.animations)
			for (const hash of layer?.cells?.[a.id]?.[id] ?? []) if (hash) hashes.add(hash);
	}
	return hashes;
}

/** Preflight happens offline and before any spending. A source rest clip can be explicitly selected in the UI. */
export async function setupPlan(
	p: Project,
	restAnim?: string,
	/** A move's name in the user's words for a message (the studio passes its display name). */
	moveWords: (id: string) => Message | string = (id) => id,
	reconnect = false
): Promise<SetupPlan> {
	const m = p.manifest,
		rig = m.rig,
		warnings: string[] = [];
	if (
		rig.cell.w !== rig.cell.h ||
		!Number.isInteger(rig.cell.w) ||
		rig.cell.w < 32 ||
		rig.cell.w > 256
	)
		throw new LocalizedError(
			'Rig setup needs a square frame of 32–256 whole pixels.',
			'setup.errors.squareFrame'
		);
	if (rig.template && rig.template !== 'mannequin')
		throw new LocalizedError(
			'Rig setup currently supports humanoid characters. This character uses a different body template.',
			'setup.errors.humanoidOnly'
		);
	const base = m.items.find((i) => i.id === rig.baseItem)!;
	if (base.layers.length !== 1)
		throw new LocalizedError(
			'Rig setup needs a single frozen base-body layer.',
			'setup.errors.singleBaseLayer'
		);
	const a = setupRestAnimation(rig, restAnim);
	if (!a)
		throw new LocalizedError('Choose a standing reference move.', 'setup.errors.chooseReference');
	const rest: SetupPlan['rest'] = {},
		frames: SetupPlan['frames'] = new Map();
	for (const d of DIRECTIONS) {
		const hash = rig.rest?.[d]?.image,
			im = hash && p.images.get(hash);
		if (im) rest[d] = im;
	}
	for (const d of rig.directions) {
		if (d.mirrorOf) continue;
		const existing = rest[d.id];
		const im = existing || cellImg(p, base.layers[0], a.id, d.id, 0);
		if (!im || !opaqueBox(im))
			throw new LocalizedError(
				`${a.id} has no ${d.id} standing reference. Choose a move with every view.`,
				'setup.errors.noStandingReference',
				{ move: moveWords(a.id) }
			);
		const top = opaqueBox(im)!.y0;
		if (top < HEADROOM_MIN)
			warnings.push(
				`${d.id} leaves ${top} px above the head; tall hair or hats may need a larger frame.`
			);
		rest[d.id] = im;
		if (!reconnect) frames.set(await cellHash(im), im);
	}
	for (const { id, mirrorOf: source } of rig.directions) {
		if (rest[id] || !source || source !== mirrorPartner(id)) continue;
		const reference = rig.rest?.[source],
			image = reference && p.images.get(reference.image);
		if (
			image &&
			reference &&
			!reference.registrationOnly &&
			hasAll(reference.keypoints) &&
			opaqueBox(image)
		)
			rest[id] = flipH(image);
	}
	const registrationDirections = DIRECTIONS.every((d) => rest[d]) ? 8 : 4;
	const required =
		registrationDirections === 8 ? DIRECTIONS : (['south', 'east', 'north', 'west'] as const);
	if (required.some((d) => !rest[d]))
		throw new LocalizedError(
			'Rig setup needs saved original standing views or all four cardinal views. Import the missing rotations first.',
			'setup.errors.needsStandingViews'
		);
	const skipped: string[] = [];
	// Reconnecting keeps every pose, so items keep fitting future moves as before.
	for (const clip of reconnect ? [] : rig.animations) {
		const rows = rig.directions
			.filter((d) => !d.mirrorOf)
			.map((d) =>
				Array.from({ length: clip.cells }, (_, i) => cellImg(p, base.layers[0], clip.id, d.id, i))
			)
			// A row with no stored frame is a genuine sparse clip; a stored blank frame is a gap, as assembly sees it.
			.filter((cells) => cells.some(Boolean));
		const usable = (im: Img | null): im is Img => !!im && !!opaqueBox(im);
		// Default and the standing move's reference frame are required; any other gap only skips its move.
		const required = (i: number) => clip.id === DEFAULT_MOVE || (clip.id === a.id && i === 0);
		const gap = rows.flatMap((cells) => cells.flatMap((im, i) => (usable(im) ? [] : [i])));
		if (gap.some(required))
			throw new LocalizedError(
				`${clip.id} contains an empty body frame.`,
				'setup.errors.emptyBodyFrame',
				{ move: moveWords(clip.id) }
			);
		if (gap.length) skipped.push(clip.id);
		for (const cells of rows)
			for (const [i, im] of cells.entries())
				// A skipped standing move still measures its reference frame, which keys the anchors.
				if (usable(im) && (!gap.length || required(i))) frames.set(await cellHash(im), im);
	}
	for (const it of reconnect ? [] : m.items.filter((i) => i.slot !== 'body' && !i.dressed))
		warnings.push(
			`${it.name} keeps its existing frames. Make it again after setup to animate it onto future moves.`
		);
	const fixedRest = rig.directions.some(({ id, mirrorOf }) => {
		const reference = rig.rest?.[id];
		return !mirrorOf && reference && !reference.registrationOnly && p.images.has(reference.image);
	});
	return {
		restAnim: a.id,
		fixedRest,
		rest,
		registrationDirections,
		frames,
		skipped,
		gens: +(0.25 + frames.size * 0.1).toFixed(2),
		warnings,
		reconnect
	};
}

/** Assemble real measurements; imported originals have no requested pose to score against. A move with a frame that has no
 *  valid joints is skipped (left without poses and listed in rigQa.redo); the standing views must all be measured. */
export async function attachImportedRig(
	p: Project,
	plan: SetupPlan,
	measured: Map<string, Keypoint[]>,
	provenance: Provenance[]
): Promise<{
	manifest: Project['manifest'];
	images: Project['images'];
	skeletons: Record<string, Skeleton>;
	rigQa: unknown;
}> {
	const manifest = structuredClone(p.manifest),
		rig = manifest.rig,
		images = new Map(p.images),
		skeletons: Record<string, Skeleton> = {};
	const base = manifest.items.find((i) => i.id === rig.baseItem)!;
	const start = base.provenance.length;
	base.provenance.push(...provenance);
	const get = async (im: Img) => {
		const hash = await cellHash(im),
			k = measured.get(hash);
		if (!hasAll(k))
			throw new LocalizedError(
				'PixelLab could not find all 18 valid joints on a standing frame. Existing artwork is unchanged; redraw that frame in Fix frames or choose a clearer standing view, then resume setup.',
				'setup.errors.jointsMissing'
			);
		return { hash, keypoints: k! };
	};
	const unmeasured = async (im: Img | undefined) =>
		!!im && !hasAll(measured.get(await cellHash(im)));
	rig.rest = { ...rig.rest };
	for (const d of rig.directions.filter((d) => !d.mirrorOf)) {
		const im = plan.rest[d.id]!,
			{ hash, keypoints } = await get(im);
		images.set(hash, im);
		rig.rest[d.id] = { image: hash, keypoints };
	}
	const built: Built = {
		rig,
		cells: {},
		pivotFrom: cellKey(plan.restAnim, rig.directions.find((d) => !d.mirrorOf)!.id, 0),
		errors: [],
		warnings: []
	};
	const byHash: Record<string, Skeleton> = {},
		clips: Record<string, ReturnType<typeof clipQa>> = {},
		warnings = [...plan.warnings],
		redo: string[] = [];
	for (const a of rig.animations) {
		const views = rig.directions.filter((d) => !d.mirrorOf);
		const standing = a.id === plan.restAnim;
		// Default and the standing move's first frame (it keys the anchors) are never skipped: get() stops setup there.
		const empty = plan.skipped.includes(a.id);
		let skip = empty;
		if (!skip && a.id !== DEFAULT_MOVE)
			for (const d of views)
				for (let i = standing ? 1 : 0; i < a.cells && !skip; i++)
					skip = await unmeasured(cellImg(p, base.layers[0], a.id, d.id, i) ?? undefined);
		if (skip) {
			delete a.sources;
			redo.push(a.id);
			warnings.push(
				empty
					? `${a.id} was skipped: one of its frames is empty. Fix that frame or make the move again to animate items on it.`
					: `${a.id} was skipped: PixelLab could not find valid joints on one of its frames. Make it again to animate items on it.`
			);
			if (standing)
				for (const d of views) {
					const im = cellImg(p, base.layers[0], a.id, d.id, 0);
					if (!im) continue;
					const { hash, keypoints } = await get(im);
					byHash[hash] = fromApi(keypoints, rig.cell);
					built.cells[cellKey(a.id, d.id, 0)] = {
						img: im,
						hash,
						box: opaqueBox(im),
						offset: [0, 0]
					};
				}
			continue;
		}
		a.sources = {};
		for (const d of rig.directions.filter((d) => !d.mirrorOf)) {
			const frames = Array.from({ length: a.cells }, (_, i) =>
				cellImg(p, base.layers[0], a.id, d.id, i)
			);
			if (!frames.some(Boolean)) continue;
			const poses: Keypoint[][] = [];
			for (const [i, im] of (frames as Img[]).entries()) {
				const { hash, keypoints } = await get(im),
					s = fromApi(keypoints, rig.cell),
					key = cellKey(a.id, d.id, i);
				poses.push(keypoints);
				skeletons[key] = s;
				byHash[hash] = s;
				built.cells[key] = { img: im, hash, box: opaqueBox(im), offset: [0, 0] };
			}
			const reference = rig.rest[d.id]!;
			const isRest = a.cells === 1 && (await cellHash(frames[0]!)) === reference.image;
			a.sources[d.id] = importedClipSource(
				reference.image,
				poses,
				provenance.map((_, i) => start + i),
				isRest
			);
			const qa = clipQa({
				anim: a.id,
				rest: plan.rest[d.id]!,
				frames: frames as Img[],
				measured: poses,
				stray: 0,
				...(fixedFacingLocomotion(a.id) ? { facing: { dir: d.id, rest: reference.keypoints } } : {})
			});
			clips[`${a.id}/${d.id}`] = qa;
			warnings.push(...[...qa.fails, ...qa.warnings].map((f) => `${a.id}/${d.id}: ${f}`));
		}
	}
	for (const d of rig.directions.filter((d) => d.mirrorOf))
		for (const a of rig.animations)
			for (let i = 0; i < a.cells; i++) {
				const src = skeletons[cellKey(a.id, d.mirrorOf!, i)];
				if (src) skeletons[cellKey(a.id, d.id, i)] = flipSkeleton(src, rig.cell.w);
			}
	// Standing-only edits made before setup already paid for their chroma references. Promote only an exact
	// standing binding; selecting another reference must never pose an item from the wrong body image.
	for (const item of manifest.items)
		if (
			item.route === 'ea2-anchor' &&
			item.standing &&
			item.key &&
			item.dressed &&
			item.baseHash === rig.baseHash
		) {
			const clip = rig.animations.find((a) => a.id === item.standing);
			if (
				clip?.cells === 1 &&
				rig.directions
					.filter((d) => !d.mirrorOf)
					.every(
						(d) =>
							item.dressed?.[d.id] &&
							matchesStanding(rig, clip, d.id, base.layers[0].cells?.[clip.id]?.[d.id]?.[0])
					)
			)
				item.route = 'skeleton-pose';
		}
	const tracks = anchorTracks(built, byHash);
	// A skipped standing move only keyed the anchors: like any skipped move it has no track of its own.
	for (const track of Object.values(tracks.anchors ?? {})) for (const id of redo) delete track[id];
	tracks.stats = tracks.stats.filter(({ animDir }) => !redo.includes(animDir.split('/')[0]));
	rig.anchors = tracks.anchors;
	warnings.push(...importedPoseIssues(rig));
	return {
		manifest,
		images,
		skeletons,
		rigQa: {
			warnings,
			pivotFrom: built.pivotFrom,
			clips,
			tracks: tracks.stats.map(({ points: _, ...t }) => t),
			...(redo.length ? { redo } : {})
		}
	};
}
