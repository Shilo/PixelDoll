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
import { clipQa, type ClipQa } from './clips.ts';
import { fixedFacingLocomotion, importedPoseIssues } from './pose-review.ts';
import { opaqueBox } from './normalize.ts';
import { fromApi, hasAll } from './poses.ts';
import { flipH, mirrorPartner } from './mirror.ts';
import { flipSkeleton, type Skeleton } from './skeleton.ts';
import type { Img } from '../image/png.ts';
import type { Item, Project, Provenance } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { LocalizedError, message, type Message } from '../message.ts';
import { EST } from '../pixellab/plans.ts';

export interface SetupPlan {
	restAnim: string;
	fixedRest: boolean;
	rest: Partial<Record<DirectionName, Img>>;
	registrationDirections: 4 | 8;
	frames: Map<Sha256, Img>;
	/** Standing or anchor references with joints already measured on these exact pixels. */
	known?: Map<Sha256, Keypoint[]>;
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
	if (!r || (requireRegistration && !rec.character?.id)) return false;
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
		: (rig.animations.find((a) => a.id === DEFAULT_MOVE) ??
			rig.animations.find((a) => /^(rest|idle|standing)$/.test(a.id)) ??
			rig.animations[0]);

function standingOriginal(p: Project, direction: DirectionName) {
	const hash = p.manifest.rig.rest?.[direction]?.image;
	const image = hash ? p.images.get(hash) : undefined;
	return image && opaqueBox(image) ? image : undefined;
}

/** A saved imported-rest binding lets the original supply joints for its color-prepared cell. */
export function setupStandingAlias(
	p: Project,
	clip: RigAnimation,
	direction: DirectionName,
	rendered: Sha256 | null | undefined
): Sha256 | undefined {
	const { rig } = p.manifest;
	const original = rig.rest?.[direction]?.image;
	if (
		original &&
		rendered !== original &&
		matchesStanding(rig, clip, direction, rendered) &&
		standingOriginal(p, direction)
	)
		return original;
}

export function setupStandingChoices(p: Project) {
	const { rig, items } = p.manifest;
	const layer = items.find((item) => item.id === rig.baseItem)?.layers[0];
	const needed = rig.directions.filter(({ id, mirrorOf }) => !mirrorOf && !standingOriginal(p, id));
	const choices = layer
		? rig.animations
				.filter((clip) =>
					needed.every(({ id }) => {
						const frame = cellImg(p, layer, clip.id, id, 0);
						return frame && opaqueBox(frame);
					})
				)
				.sort((a, b) => Number(b.cells === 1) - Number(a.cells === 1))
		: [];
	const canonical = needed.length
		? (choices.find(({ id }) => id === DEFAULT_MOVE) ??
			choices.find(
				({ id }) =>
					/^(rest|idle|standing)$/.test(id) && !rig.animations.some((a) => a.id === DEFAULT_MOVE)
			))
		: setupRestAnimation(rig);
	return { canonical, choices, needsReference: !!needed.length };
}

/** Saved generated and fitted poses are authoritative for their unchanged artwork. */
function keptSource(
	p: Project,
	body: Item,
	clip: RigAnimation,
	direction: DirectionName
): ClipSource | undefined {
	const source = clip.sources?.[direction];
	const cells = body.layers[0].cells?.[clip.id]?.[direction];
	if (
		!source ||
		source.keypoints?.length !== clip.cells ||
		!source.keypoints.every(hasAll) ||
		cells?.length !== clip.cells ||
		!cells.every((hash) => {
			const im = hash && p.images.get(hash);
			return im && opaqueBox(im);
		}) ||
		(!(clip.cells === 1 && source.reference === cells[0]) &&
			body.frameEdits?.some(
				(edit) =>
					edit.anim === clip.id &&
					edit.frames.some(
						(frame) =>
							frame.dir === direction &&
							frame.layers.some(
								({ before, after }) => before !== after && after === cells[frame.cell]
							)
					)
			))
	)
		return;
	return source;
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
	const references = restAnim || reconnect ? undefined : setupStandingChoices(p);
	const a = references ? references.canonical : setupRestAnimation(rig, restAnim);
	if (references && !a && !references.choices.length)
		throw new LocalizedError(
			'No standing pose has every required view. Import standing rotations or repair the missing frames.',
			'setup.errors.noStandingArtwork'
		);
	if (!a)
		throw new LocalizedError('Choose a standing reference move.', 'setup.errors.chooseReference');
	const rest: SetupPlan['rest'] = {},
		frames: SetupPlan['frames'] = new Map(),
		known = new Map<Sha256, Keypoint[]>();
	if (!reconnect) {
		for (const { id, mirrorOf } of rig.directions) {
			if (mirrorOf) continue;
			for (const clip of rig.animations) {
				const source = keptSource(p, base, clip, id);
				const hashes = base.layers[0].cells?.[clip.id]?.[id] ?? [];
				source?.measured?.forEach((points, cell) => {
					const hash = hashes[cell];
					if (hash && hasAll(points)) known.set(hash, points);
				});
			}
			const original = rig.rest?.[id];
			if (original && !original.registrationOnly && hasAll(original.keypoints))
				known.set(original.image, original.keypoints);
		}
	}
	const measure = async (im: Img) => {
		const hash = await cellHash(im);
		if (!known.has(hash)) frames.set(hash, im);
	};
	for (const d of DIRECTIONS) {
		const im = standingOriginal(p, d);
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
		if (!reconnect) await measure(im);
	}
	for (const { id, mirrorOf: source } of rig.directions) {
		if (rest[id] || !source || source !== mirrorPartner(id)) continue;
		// Registration takes images. The drawn view's joints are measured once and the mirror follows it.
		const image = rest[source];
		if (image && !rig.rest?.[source]?.registrationOnly) rest[id] = flipH(image);
	}
	const registrationDirections = DIRECTIONS.every((d) => rest[d]) ? 8 : 4;
	const missing = (['south', 'east', 'north', 'west'] as const).filter((d) => !rest[d]);
	if (missing.length)
		throw new LocalizedError(
			'Rig setup needs saved original standing views or all four cardinal views. Import the missing rotations first.',
			'setup.errors.needsStandingViews',
			{ directions: missing.map((d) => message(`directionInline.${d}`)) }
		);
	const skipped: string[] = [];
	// Reconnecting keeps every pose, so items keep fitting future moves as before.
	for (const clip of reconnect ? [] : rig.animations) {
		const rows = rig.directions
			.filter((d) => !d.mirrorOf && !keptSource(p, base, clip, d.id))
			.map(({ id }) => ({
				alias: setupStandingAlias(p, clip, id, base.layers[0].cells?.[clip.id]?.[id]?.[0]),
				cells: Array.from({ length: clip.cells }, (_, i) =>
					cellImg(p, base.layers[0], clip.id, id, i)
				)
			}))
			// A row with no stored frame is a genuine sparse clip; a stored blank frame is a gap, as assembly sees it.
			.filter(({ cells }) => cells.some(Boolean));
		const usable = (im: Img | null): im is Img => !!im && !!opaqueBox(im);
		// Default and the standing move's reference frame are required; any other gap only skips its move.
		const required = (i: number) => clip.id === a.id && (clip.id === DEFAULT_MOVE || i === 0);
		const gap = rows.flatMap(({ cells }) => cells.flatMap((im, i) => (usable(im) ? [] : [i])));
		if (gap.some(required))
			throw new LocalizedError(
				`${clip.id} contains an empty body frame.`,
				'setup.errors.emptyBodyFrame',
				{ move: moveWords(clip.id) }
			);
		if (gap.length) skipped.push(clip.id);
		for (const { alias, cells } of rows)
			for (const [i, im] of cells.entries())
				// A skipped standing move still measures its reference frame, which keys the anchors.
				if (usable(im) && (!gap.length || required(i)))
					await measure(alias ? p.images.get(alias)! : im);
		if (clip.id === a.id)
			for (const { id, mirrorOf } of rig.directions) {
				if (mirrorOf || !keptSource(p, base, clip, id)) continue;
				const first = cellImg(p, base.layers[0], clip.id, id, 0);
				if (first) await measure(first);
			}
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
		known,
		skipped,
		gens: +(0.25 + frames.size * EST).toFixed(2),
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
	provenance: Provenance[],
	saved?: Pick<StoredProject, 'skeletons' | 'rigQa'>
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
	const pointsAt = (hash: Sha256) => measured.get(hash) ?? plan.known?.get(hash);
	const get = async (im: Img, alias?: Sha256) => {
		const hash = await cellHash(im),
			k = pointsAt(alias ?? hash);
		if (!hasAll(k))
			throw new LocalizedError(
				'PixelLab could not find all 18 valid joints on a standing frame. Existing artwork is unchanged; redraw that frame in Fix frames or choose a clearer standing view, then resume setup.',
				'setup.errors.jointsMissing'
			);
		return { hash, keypoints: k! };
	};
	const unmeasured = async (im: Img | null, alias?: Sha256) =>
		!!im && !hasAll(pointsAt(alias ?? (await cellHash(im))));
	rig.rest = { ...rig.rest };
	for (const d of rig.directions.filter((d) => !d.mirrorOf)) {
		const im = plan.rest[d.id]!,
			{ hash, keypoints } = await get(im);
		images.set(hash, im);
		const registrationImage = rig.rest[d.id]?.registrationImage;
		rig.rest[d.id] = { image: hash, keypoints, ...(registrationImage && { registrationImage }) };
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
	const retained = new Map<string, Set<DirectionName>>();
	const previous = saved?.rigQa as
		| { clips?: Record<string, ClipQa>; warnings?: string[]; tracks?: { animDir: string }[] }
		| undefined;
	for (const a of rig.animations) {
		const drawn = rig.directions.filter((d) => !d.mirrorOf);
		const sources: NonNullable<RigAnimation['sources']> = {};
		const standing = a.id === plan.restAnim;
		const kept = new Set<DirectionName>();
		for (const { id } of drawn) {
			const source = keptSource(p, base, a, id);
			if (!source) continue;
			sources[id] = source;
			kept.add(id);
			for (const mirror of rig.directions.filter((dir) => dir.mirrorOf === id)) kept.add(mirror.id);
			for (let i = 0; i < a.cells; i++) {
				const key = cellKey(a.id, id, i);
				skeletons[key] =
					saved?.skeletons?.[key] ??
					fromApi(source.measured?.[i] ?? source.keypoints![i], rig.cell);
			}
			const row = `${a.id}/${id}`;
			if (previous?.clips?.[row]) clips[row] = previous.clips[row];
			warnings.push(
				...(previous?.warnings ?? []).filter((warning) => warning.startsWith(`${row}:`))
			);
			if (standing) {
				const im = cellImg(p, base.layers[0], a.id, id, 0)!;
				const { hash, keypoints } = await get(im);
				byHash[hash] = fromApi(keypoints, rig.cell);
				built.cells[cellKey(a.id, id, 0)] = { img: im, hash, box: opaqueBox(im), offset: [0, 0] };
			}
		}
		if (kept.size) retained.set(a.id, kept);
		const views = drawn
			.filter(({ id }) => !kept.has(id))
			.map(({ id }) => ({
				id,
				alias: setupStandingAlias(p, a, id, base.layers[0].cells?.[a.id]?.[id]?.[0])
			}));
		// Default and the standing move's first frame (it keys the anchors) are never skipped: get() stops setup there.
		const empty = plan.skipped.includes(a.id);
		let skip = empty;
		if (!skip && (a.id !== DEFAULT_MOVE || !standing))
			for (const { id, alias } of views)
				for (let i = standing ? 1 : 0; i < a.cells && !skip; i++)
					skip = await unmeasured(cellImg(p, base.layers[0], a.id, id, i), alias);
		if (skip) {
			if (kept.size) {
				a.sources = sources;
				redo.push(
					...views
						.filter(({ id }) => base.layers[0].cells?.[a.id]?.[id]?.some(Boolean))
						.map(({ id }) => `${a.id}/${id}`)
				);
			} else {
				delete a.sources;
				redo.push(a.id);
			}
			warnings.push(
				empty
					? `${a.id} was skipped: one of its frames is empty. Fix that frame or make the move again to animate items on it.`
					: `${a.id} was skipped: PixelLab could not find valid joints on one of its frames. Make it again to animate items on it.`
			);
			if (standing)
				for (const { id, alias } of views) {
					const im = cellImg(p, base.layers[0], a.id, id, 0);
					if (!im) continue;
					const { hash, keypoints } = await get(im, alias);
					byHash[hash] = fromApi(keypoints, rig.cell);
					built.cells[cellKey(a.id, id, 0)] = {
						img: im,
						hash,
						box: opaqueBox(im),
						offset: [0, 0]
					};
				}
			continue;
		}
		a.sources = sources;
		for (const { id, alias } of views) {
			const frames = Array.from({ length: a.cells }, (_, i) =>
				cellImg(p, base.layers[0], a.id, id, i)
			);
			if (!frames.some(Boolean)) continue;
			const poses: Keypoint[][] = [];
			for (const [i, im] of (frames as Img[]).entries()) {
				const { hash, keypoints } = await get(im, alias),
					s = fromApi(keypoints, rig.cell),
					key = cellKey(a.id, id, i);
				poses.push(keypoints);
				skeletons[key] = s;
				byHash[hash] = s;
				built.cells[key] = { img: im, hash, box: opaqueBox(im), offset: [0, 0] };
			}
			const reference = rig.rest[id]!;
			const isRest = a.cells === 1 && (!!alias || (await cellHash(frames[0]!)) === reference.image);
			a.sources[id] = importedClipSource(
				reference.image,
				poses,
				provenance.map((_, i) => start + i),
				isRest
			);
			const qa = clipQa({
				anim: a.id,
				rest: plan.rest[id]!,
				frames: frames as Img[],
				measured: poses,
				stray: 0,
				...(fixedFacingLocomotion(a.id) ? { facing: { dir: id, rest: reference.keypoints } } : {})
			});
			clips[`${a.id}/${id}`] = qa;
			warnings.push(...[...qa.fails, ...qa.warnings].map((f) => `${a.id}/${id}: ${f}`));
		}
	}
	for (const d of rig.directions.filter((d) => d.mirrorOf))
		for (const a of rig.animations)
			for (let i = 0; i < a.cells; i++) {
				const src = skeletons[cellKey(a.id, d.mirrorOf!, i)];
				if (src) {
					const key = cellKey(a.id, d.id, i);
					skeletons[key] =
						(retained.get(a.id)?.has(d.id) && saved?.skeletons?.[key]) ||
						flipSkeleton(src, rig.cell.w);
				}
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
	for (const track of Object.values(tracks.anchors ?? {})) {
		for (const id of redo) {
			const [clip, direction] = id.split('/') as [string, DirectionName?];
			if (direction) delete track[clip]?.[direction];
			else delete track[clip];
		}
	}
	tracks.stats = tracks.stats.filter(({ animDir }) => {
		const [clip, direction] = animDir.split('/') as [string, DirectionName];
		return !redo.includes(clip) && !redo.includes(animDir) && !retained.get(clip)?.has(direction);
	});
	for (const [id, track] of Object.entries(p.manifest.rig.anchors ?? {}) as [
		keyof NonNullable<Rig['anchors']>,
		NonNullable<Rig['anchors']>[keyof NonNullable<Rig['anchors']>]
	][]) {
		for (const [clip, directions] of retained) {
			for (const direction of directions) {
				const points = track?.[clip]?.[direction];
				if (points)
					((tracks.anchors ??= {})[id] ??= {})[clip] = {
						...tracks.anchors?.[id]?.[clip],
						[direction]: structuredClone(points)
					};
			}
		}
	}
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
			tracks: [
				...tracks.stats.map(({ points: _, ...t }) => t),
				...(previous?.tracks ?? []).filter(({ animDir }) => {
					const [clip, direction] = animDir.split('/');
					return retained.get(clip)?.has(direction as DirectionName);
				})
			],
			...(redo.length ? { redo } : {})
		}
	};
}
