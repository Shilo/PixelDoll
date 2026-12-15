import { DEFAULT_MOVE, type DirectionName, type RigAnimation } from '../lib/rig/rig.ts';
import { stateClipBase } from '../lib/rig/poses.ts';
import { opaqueBox } from '../lib/rig/normalize.ts';
import type { BodyFitting } from '../lib/frames/body-fit-record.ts';
import type { Project } from '../lib/store/manifest.ts';
import { clipNameId } from './clipName.ts';
import { resolveMoveSource } from './moveSource.ts';

const poseNames = {
	sitting: ['sitting', 'seated'],
	riding: ['riding', 'mounted', 'astride'],
	lying: ['lying', 'lying-down'],
	prone: ['prone'],
	supine: ['supine'],
	climbing: ['climbing'],
	hanging: ['hanging']
} as const;
type StartingPose = keyof typeof poseNames;

const poseWords = Object.entries(poseNames) as [StartingPose, readonly string[]][];
const poseNamed = (name: string) =>
	poseWords.find(([, names]) => names.includes(clipNameId(name)))?.[0];

const startCue = /^(?:the character\s+)?(?:start(?:s|ing)?|begin(?:s|ning)?)\s+/i;
const correctionPrefix = /^(?:(?:but|or|actually|instead)\s+)+/i;
const posePrefix = /^(?:from|while|already)\s+(?:(?:a|an|the)\s+)?/i;
const ambiguousOpening =
	/^(?:(?:the character|by)\s+)?(?:sit(?:s|ting)?|seated|ride|rides|riding|mounted|astride|climb(?:s|ing)?|hanging|lie down|lies down|lying|prone|supine|get(?:ting|s)? up)\b/i;

// Recognize affirmative English opening phrases. Later action mentions and negated instructions are
// outside that grammar. A second opening directive needs a choice in the picker.
export function moveStartingPose(
	text: string,
	usesBuiltInMotion: boolean
): StartingPose | 'uncertain' | undefined {
	if (usesBuiltInMotion) return;
	const [first, boundary, ...later] = text.trim().split(/([,.:;!?\n]+)/);
	const [initial, ...sequence] = first.split(/\s+(?:and\s+)?then\s+/i);
	const clause = initial.trim();
	const hasStartCue = startCue.test(clause);
	const opening = clause.replace(startCue, '');
	const pose = poseNamed(opening.replace(posePrefix, '').replace(/\s+(?:pose|position)$/i, ''));
	const explicitPose =
		pose && (posePrefix.test(opening) || /^(?:seated|mounted|prone|supine)$/i.test(opening));
	const standing =
		hasStartCue && /^(?:from\s+|by\s+)?(?:a\s+)?(?:standing|upright)\b/i.test(opening);
	if (
		(explicitPose || standing) &&
		(boundary?.includes('?') ||
			later.some((part) => startCue.test(part.trim().replace(correctionPrefix, ''))) ||
			[...sequence, ...later].some((part) =>
				part
					.split(/\s+(?:or|but)\s+/i)
					.slice(1)
					.some((alternative) => startCue.test(alternative.trim().replace(correctionPrefix, '')))
			))
	)
		return 'uncertain';
	if (explicitPose) return pose;
	if (
		standing ||
		/^(?:the character\s+)?(?:sit(?:s)? down|lie(?:s)? down|mount(?:s)? (?:a|the|an))\b/i.test(
			opening
		)
	)
		return;
	if (ambiguousOpening.test(opening.replace(posePrefix, ''))) return 'uncertain';
}

// Start from accepts a State without fitted joints and measures them with the Move, so this does too.
export function matchingMoveStates(
	{ manifest, images }: Project,
	pose: StartingPose,
	directions: readonly DirectionName[],
	fitting?: BodyFitting
): RigAnimation[] {
	if (!directions.length) return [];
	const { w, h } = manifest.rig.cell;
	return manifest.rig.animations.filter((clip) => {
		if (
			clip.kind !== 'state' ||
			clip.id === DEFAULT_MOVE ||
			poseNamed(clip.name ?? stateClipBase(clip.id)) !== pose
		)
			return false;
		const source = resolveMoveSource(manifest, { clip: clip.id }, directions, false, fitting);
		return (
			source &&
			directions.every((direction) => {
				const view = source.views[direction];
				const image = view && images.get(view.image);
				return image?.w === w && image.h === h && !!opaqueBox(image);
			})
		);
	});
}
