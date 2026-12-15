import { sha256, stableStringify } from '../../lib/image/hash.ts';
import { opaqueBox } from '../../lib/rig/normalize.ts';
import type { Project } from '../../lib/store/manifest.ts';
import type { StoredProject } from '../../lib/store/project.ts';
import { get } from '../../lib/store/db.ts';
import { genDirs } from '../movePricing.ts';
import { moveReferenceView } from '../moveSource.ts';
import { moveCandidateHasStructuralFailure, type MoveCandidate } from '../replaceMove.ts';
import { AgentError } from './contract.ts';

export async function moveFacts(id: string, project: Project) {
	const demo = id.startsWith('fixture:');
	const record = demo ? undefined : await get<StoredProject>('projects', id);
	const manifest = record?.manifest;
	const canAdd =
		!!manifest &&
		manifest.rig.cell.w === manifest.rig.cell.h &&
		genDirs(manifest).every((dir) => {
			const view = moveReferenceView(manifest, {}, dir);
			const image = view && project.images.get(view.image);
			return !!image && !!opaqueBox(image);
		});
	return {
		record,
		addMove: canAdd
			? { canAdd }
			: {
					canAdd,
					code: demo ? 'unsupported' : 'needs_user',
					reason: demo
						? 'Copy the demo before adding moves.'
						: 'Add move needs a square frame and usable starting artwork for every drawn direction.'
				},
		moveReviews: Object.values(record?.moveReviews ?? {}).map((candidate) => ({
			...reviewFacts(candidate),
			next: 'Call render_frames with review true for the candidateId.'
		}))
	};
}

/** What identifies the artwork of a move review: its run, seed and frames. A new run or a redraw of the review changes it,
 *  so a decision binds to the candidate the agent looked at. */
export async function candidateIdOf(candidate: MoveCandidate) {
	const { seed, activityScope } = candidate.spec;
	const hash = await sha256(stableStringify({ seed, activityScope, cells: candidate.cells }));
	return hash.slice(0, 16);
}

/** A move review waiting for a decision, as agents see it. */
export function reviewFacts(candidate: MoveCandidate) {
	return {
		moveId: candidate.spec.id,
		redraw: !!candidate.spec.replace,
		directions: candidate.dirs,
		frames: candidate.animation.cells,
		playback: candidate.animation.frames,
		loop: candidate.animation.loop,
		loopIntent: candidate.animation.moveLoop ?? null,
		canAccept: !moveCandidateHasStructuralFailure(candidate),
		warnings: candidate.warnings,
		checks: Object.fromEntries(
			Object.entries(candidate.checks).map(([clip, qa]) => [
				clip,
				{
					fails: qa.fails,
					warnings: qa.warnings,
					strayPx: qa.stray,
					disconnectedPixels: qa.disconnectedPixels
				}
			])
		)
	};
}

export async function reviewOf(candidate: MoveCandidate) {
	return { ...reviewFacts(candidate), candidateId: await candidateIdOf(candidate) };
}

/** The character's move review, or a refusal naming the ones that wait. Without a move id, the only waiting one. */
export function reviewFor(
	record: Pick<StoredProject, 'moveReviews'> | undefined,
	moveId: string | undefined
) {
	const reviews = record?.moveReviews ?? {};
	const waiting = Object.keys(reviews);
	if (moveId === undefined && waiting.length === 1) return reviews[waiting[0]];
	if (moveId !== undefined && Object.hasOwn(reviews, moveId)) return reviews[moveId];
	if (!waiting.length)
		throw new AgentError(
			`No Move review is waiting${moveId === undefined ? '' : ` for "${moveId}"`}.`,
			'not_found'
		);
	throw new AgentError(
		`${moveId === undefined ? 'Pass clipId: the Move to review.' : `No move review for "${moveId}".`} Waiting: ${waiting.join(', ')}.`,
		'not_found'
	);
}

/** The project with a review's frames in place of the saved move, to draw them before anyone decides. */
export async function withReview(project: Project, candidate: MoveCandidate): Promise<Project> {
	const manifest = structuredClone(project.manifest),
		rig = manifest.rig,
		id = candidate.spec.id;
	const at = rig.animations.findIndex((move) => move.id === id);
	if (at >= 0) rig.animations[at] = candidate.animation;
	else rig.animations.push(candidate.animation);
	const base = manifest.items.find((item) => item.id === rig.baseItem);
	if (base?.layers[0]) (base.layers[0].cells ??= {})[id] = candidate.cells;
	const { readMoveCandidateImages } = await import('../create.ts');
	const frames = await readMoveCandidateImages(candidate);
	return { ...project, manifest, images: new Map([...project.images, ...frames]) };
}
