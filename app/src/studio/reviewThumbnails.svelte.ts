import { SvelteMap } from 'svelte/reactivity';
import type { Img } from '../lib/image/png.ts';
import type { DirectionName, RigDirection } from '../lib/rig/rig.ts';
import { flipH } from '../lib/rig/mirror.ts';
import { cropAll } from './model.ts';
import type { MoveCandidate } from './replaceMove.ts';

type Facings = Readonly<Partial<Record<DirectionName, readonly (Img | null)[]>>>;
type Direction = Pick<RigDirection, 'id' | 'mirrorOf'>;

// Unsaved results waiting for review live in storage, not in the project: each row reads them once, then rerenders.
const loaded = new SvelteMap<string, Facings | null>();
const started = new Set<string>();
const shown = new Map<string, readonly Img[]>();

function read(key: string, load: () => Promise<Facings>): Facings | null | undefined {
	if (!started.has(key)) {
		started.add(key);
		load().then(
			(facings) => loaded.set(key, facings),
			(cause) => {
				// The row stays usable without a picture; opening it reports why the result cannot be read.
				console.warn('A review thumbnail could not be read.', cause);
				loaded.set(key, null);
			}
		);
	}
	return loaded.get(key);
}

/** The requested facing, else its mirror source flipped, else the first facing with art, each cropped as one clip. */
function facingFrames(
	key: string,
	facings: Facings,
	directions: readonly Direction[],
	facing: DirectionName
): readonly Img[] {
	const id = `${key}\n${facing}`;
	const cached = shown.get(id);
	if (cached) return cached;
	const art = (direction: DirectionName) =>
		facings[direction]?.filter((image): image is Img => !!image) ?? [];
	const source = directions.find(({ id }) => id === facing)?.mirrorOf;
	let frames = art(facing);
	if (!frames.length && source) frames = art(source).map(flipH);
	for (const { id } of directions) if (!frames.length) frames = art(id);
	const result = frames.length ? cropAll(frames) : [];
	shown.set(id, result);
	return result;
}

/** A move waiting for review, played in the Studio facing and frame like a saved move's row. */
export function moveReviewThumbnail(
	candidate: MoveCandidate,
	directions: readonly Direction[],
	facing: DirectionName,
	frame: number,
	readImages: (candidate: MoveCandidate) => Promise<Map<string, Img>>
): Img | null {
	const key = `move\n${candidate.spec.id}\n${candidate.input}\n${JSON.stringify(candidate.cells)}`;
	const facings = read(key, async () => {
		const images = await readImages(candidate);
		const cells = candidate.animation.frames.map(({ cell }) => cell);
		return Object.fromEntries(
			Object.entries(candidate.cells).map(([direction, hashes]) => [
				direction,
				cells.map((cell) => images.get(hashes?.[cell] ?? '') ?? null)
			])
		);
	});
	if (!facings) return null;
	const frames = facingFrames(key, facings, directions, facing);
	return frames.length ? frames[((frame % frames.length) + frames.length) % frames.length] : null;
}

/** A State waiting for review: its drawn view in the Studio facing. `version` changes when more views finish. */
export function stateReviewThumbnail(
	token: string,
	version: string,
	directions: readonly Direction[],
	facing: DirectionName,
	readViews: () => Promise<{ direction: DirectionName; image: Img }[]>
): Img | null {
	const key = `state\n${token}\n${version}`;
	const facings = read(key, async () =>
		Object.fromEntries((await readViews()).map(({ direction, image }) => [direction, [image]]))
	);
	return facings ? (facingFrames(key, facings, directions, facing)[0] ?? null) : null;
}
