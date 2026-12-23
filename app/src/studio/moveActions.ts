import { skeletonCatalogs, type MoveActionGroup } from '../lib/pixellab/motionCatalog.ts';
import {
	CHARACTER_ACTION_TEMPLATES,
	MOVE_TEMPLATES,
	savedCharacterActionTemplate,
	type CharacterActionTemplate,
	type MoveTemplate
} from '../lib/pixellab/routes.ts';
import type { ClipSource, RigAnimation } from '../lib/rig/rig.ts';
import type { Provenance } from '../lib/store/manifest.ts';
import { moveTemplatePrompt, type MoveAnimationModel } from './moveAnimationOptions.ts';

export type SkeletonPreset = { body: string; clip: string };
export const skeletonPresetMode = (preset?: SkeletonPreset) =>
	preset && preset.body !== 'mannequin' ? ('template' as const) : ('skeleton-v3' as const);
// These clips had torn frames, invented props, or a facing error in the November mannequin study.
export const mannequinClipsToReview = new Set([
	'backflip',
	'cross-punch',
	'crouched-walking',
	'crouching',
	'drinking',
	'falling-back-death',
	'fireball',
	'flying-kick',
	'front-flip',
	'high-kick',
	'hurricane-kick',
	'jumping-1',
	'lead-jab',
	'leg-sweep',
	'picking-up',
	'pull-heavy-object',
	'pushing',
	'roundhouse-kick',
	'running-slide',
	'sad-walk',
	'surprise-uppercut',
	'taking-punch',
	'throw-object'
]);

export function actionWarningKey(native?: { loop: boolean }, skeleton?: SkeletonPreset) {
	if (native && !native.loop) return 'moveSheet.actionTemplateAttackEffects';
	if (skeleton?.body === 'mannequin' && mannequinClipsToReview.has(skeleton.clip))
		return 'moveSheet.actionReviewFrames';
}
export type MoveAction = {
	id: string;
	name: string;
	clipName?: string;
	group: MoveActionGroup;
	frames?: number;
	loop: boolean;
	prompt: string;
	skeleton?: SkeletonPreset;
	native?: CharacterActionTemplate;
	authored?: true;
	/** Always drawn from its description: PixelLab has no version of its own that this body could run. */
	described?: true;
};

const ANIMAL_WALK =
	'walking forward, lifting and placing each leg in turn, continuous even strides, no stopping or settling into a standing pose';
/** What a four-legged body does in place of a person's punches and kicks. This wording drew the action in every view of a
 *  wolf or a horse; "a hit" in Hurt drew blood (docs/research/2026-12-23-animal-moves.md). */
export const ANIMAL_ACTIONS: readonly (readonly [
	id: string,
	group: MoveActionGroup,
	prompt: string
])[] = [
	['jump', 'movement', 'leaping up with all four legs off the ground, then landing'],
	['bite', 'combat', 'lunging the head forward and biting, jaws open then snapping shut'],
	['claw-swipe', 'combat', 'raising one front paw and swiping it forward, then setting it down'],
	[
		'pounce',
		'combat',
		'crouching low, then pouncing forward with both front legs reaching out, and landing'
	],
	['rear-up', 'combat', 'rearing up on the hind legs, front legs kicking the air, then landing'],
	['hind-kick', 'combat', 'kicking back hard with both hind legs, then landing'],
	[
		'hurt',
		'reactions',
		'recoiling backward in pain with the head pulled low, then standing up straight again'
	],
	['death', 'reactions', 'legs giving way, falling onto its side and lying still'],
	[
		'howl',
		'everyday',
		'tilting the head back and howling at the sky with all four paws on the ground'
	],
	['eating', 'everyday', 'lowering the head to the ground and eating']
];

export function skeletonPreset(preset: SkeletonPreset): MoveTemplate | undefined {
	const { body, clip } = preset;
	if (!Object.hasOwn(skeletonCatalogs, body)) return;
	const entry = skeletonCatalogs[body].find(([id]) => id === clip);
	if (!entry) return;
	const [, frames, , loop, name] = entry;
	const known = MOVE_TEMPLATES[name ?? clip];
	return {
		name: name ?? clip,
		template: clip,
		frames,
		loop: !!loop,
		action:
			known?.template === clip
				? (known.prompt ?? known.action)
				: clip.replace(/-\d+(?:-frames)?$/, '').replaceAll('-', ' ')
	};
}

/** The ready-made actions of a registered body. A rig that cannot take Skeleton V3 (a generated four-legged one, whose
 *  rig.template names its body) gets no skeleton clips: PixelLab's native gaits and the animal actions. */
export function moveActions(body: string | undefined, skeletons = true): MoveAction[] {
	const options: MoveAction[] = [];
	for (const [key, action] of Object.entries(CHARACTER_ACTION_TEMPLATES)) {
		// The others are punches and kicks.
		if (!skeletons && !action.loop) continue;
		options.push({
			id: key,
			name: key,
			group: key === 'breathing-idle' ? 'rests' : action.loop ? 'movement' : 'combat',
			frames: action.frames,
			loop: action.loop,
			prompt: !skeletons && key === 'walk' ? ANIMAL_WALK : moveTemplatePrompt(key),
			native: key as CharacterActionTemplate
		});
	}
	const catalog =
		skeletons && body && Object.hasOwn(skeletonCatalogs, body) ? skeletonCatalogs[body] : [];
	for (const [clip, frames, group, loop, name = clip] of catalog) {
		const skeleton = { body: body!, clip };
		const matching = options.find((action) => action.name === name);
		if (matching?.frames === frames) {
			matching.skeleton = skeleton;
			continue;
		}
		const id = matching
			? `${name}-${frames}-frames`
			: name === 'standing'
				? 'rise-to-standing'
				: name;
		options.push({
			id,
			name: id,
			clipName: (name === 'standing' ? id : name).replace(/-\d+-frames$/, ''),
			group,
			frames,
			loop: !!loop,
			prompt: skeletonPreset(skeleton)!.action,
			skeleton
		});
	}
	if (skeletons && (body === 'mannequin' || !body)) {
		for (const [id, group] of [
			['idle', 'rests'],
			['slash', 'combat'],
			['cast', 'combat'],
			['hurt', 'reactions'],
			['death', 'reactions']
		] as const) {
			options.push({
				id,
				name: id,
				group,
				loop: id === 'idle',
				prompt: moveTemplatePrompt(id),
				authored: true
			});
		}
	}
	if (!skeletons)
		for (const [id, group, prompt] of ANIMAL_ACTIONS)
			options.push({ id, name: id, group, frames: 8, loop: false, prompt, described: true });
	return options;
}

/** What a custom move sends to repeat a ready-made action: its description, plus any wording the user added. */
export const describedAction = (entry: MoveAction, wording = '') =>
	wording.trim() ? `${entry.prompt}\n${wording.trim()}` : entry.prompt;

// PixelLab's numbered and other-length takes of one action, listed apart from the main ones.
const variation = (id: string) =>
	id === 'walking' ||
	(/-\d+(?:-frames)?$/.test(id) &&
		!id.startsWith('fight-stance-idle') &&
		!id.startsWith('jumping-'));

/** Actions in picker order: the moves already saved and the variations stay out of the everyday groups. */
export function groupMoveActions(
	actions: readonly MoveAction[],
	saved: ReadonlySet<string>
): { group: MoveActionGroup | 'variations' | 'redraw'; entries: MoveAction[] }[] {
	const groupOf = (action: MoveAction) =>
		saved.has(action.id) ? 'redraw' : variation(action.id) ? 'variations' : action.group;
	const order = (a: MoveAction, b: MoveAction) =>
		(a.clipName ?? a.name).localeCompare(b.clipName ?? b.name, 'en', { numeric: true }) ||
		(a.frames ?? 0) - (b.frames ?? 0);
	return (
		['movement', 'rests', 'combat', 'reactions', 'everyday', 'variations', 'redraw'] as const
	).flatMap((group) => {
		const entries = actions.filter((action) => groupOf(action) === group);
		const common = entries.filter(
			({ skeleton, native, authored }) => native || authored || !skeleton
		);
		const rest = entries.filter((action) => !common.includes(action)).sort(order);
		return entries.length ? [{ group, entries: [...common, ...rest] }] : [];
	});
}

export function actionModels(action: MoveAction): MoveAnimationModel[] {
	if (action.described) return ['pixminimax', 'v3'];
	return [
		...(action.skeleton || action.authored ? (['skeleton-v3'] as const) : []),
		...(action.native ? (['pixminimax'] as const) : []),
		...(action.native && CHARACTER_ACTION_TEMPLATES[action.native].v3 ? (['v3'] as const) : [])
	];
}

/** A ready-made action's model when the preferred one cannot run it: V3 where offered, which held the facing in the
 *  December study where PixMiniMax turned Full sprint almost side-on, else the action's first model. */
export const presetFallbackModel = (models: readonly MoveAnimationModel[]) =>
	models.includes('v3') ? 'v3' : models[0];

/** The PixelLab template a clip was imported with, until any of its views is redrawn with a motion of its own. */
export const savedTemplateClip = (clip?: RigAnimation) =>
	Object.values(clip?.sources ?? {}).some((source) => source.motion)
		? undefined
		: clip?.source?.template_animation_id;

/** The ready-made action a saved move was made with. Pass the character's link to match an animal clip only while the
 *  link that drew it is current: animal bodies share clip names, so a clip from another link may be another body's. */
type ClipOrigin = { link?: string; provenance: readonly Provenance[] };
const drawnElsewhere = (source: ClipSource, origin?: ClipOrigin) =>
	!!origin?.link &&
	source.provenance.some((index) => {
		const drawnBy = (origin.provenance[index]?.params as { character_id?: unknown } | undefined)
			?.character_id;
		return typeof drawnBy === 'string' && drawnBy !== origin.link;
	});
const bodiesWith = (clip: string) =>
	Object.keys(skeletonCatalogs).filter((body) =>
		skeletonCatalogs[body].some(([id]) => id === clip)
	);

/** The body a saved `managed-<mode>:<clip>` motion was drawn on. A Skeleton V3 clip names the mannequin; an animal
 *  template uses the rig's own body when it holds the clip, else (a linked rig names no body) one holding the clip with the
 *  saved length, then one at least that long, as a template only samples its frames down. A shortened clip's body is a
 *  guess, so its quote may be off by the difference between bodies. */
export function savedPresetBody(
	mode: string,
	clip: string,
	frames: number,
	rigBody?: string
): SkeletonPreset | undefined {
	if (mode === 'skeleton-v3') return { body: 'mannequin', clip };
	const bodies = bodiesWith(clip).filter((body) => body !== 'mannequin');
	const body =
		bodies.find((body) => body === rigBody) ??
		bodies.find((body) => skeletonPreset({ body, clip })?.frames === frames) ??
		bodies.find((body) => (skeletonPreset({ body, clip })?.frames ?? 0) >= frames) ??
		bodies[0];
	return body ? { body, clip } : undefined;
}

/** The registered body a character's saved PixelLab clips prove: the one body whose catalog holds every clip they name (a
 *  Skeleton V3 clip names the mannequin). Clips drawn through another link prove nothing. */
export function savedClipsBody(clips: readonly RigAnimation[], origin?: ClipOrigin) {
	let bodies: string[] | undefined;
	const narrow = (candidates: string[]) =>
		(bodies = bodies ? bodies.filter((body) => candidates.includes(body)) : candidates);
	for (const clip of clips) {
		for (const source of Object.values(clip.sources ?? {})) {
			const managed = source?.motion?.match(/^managed-(skeleton-v3|template):(.+)$/);
			if (!managed || drawnElsewhere(source!, origin)) continue;
			narrow(
				managed[1] === 'skeleton-v3'
					? ['mannequin']
					: bodiesWith(managed[2]).filter((body) => body !== 'mannequin')
			);
		}
		const template = savedTemplateClip(clip);
		if (template) narrow(bodiesWith(template));
	}
	return bodies?.length === 1 ? bodies[0] : undefined;
}

/** The action a saved clip was made with, whatever the character's current link or body can redraw: a copy keeps its
 *  wording. Its body comes from the clip's own mode and length (savedPresetBody); an import that names no mode takes
 *  the mannequin when it has the clip, else an animal. */
export function savedClipAction(clip: RigAnimation) {
	const managed = Object.values(clip.sources ?? {})
		.map((source) => source?.motion?.match(/^managed-(skeleton-v3|template):(.+)$/))
		.find(Boolean);
	const template = savedTemplateClip(clip);
	const preset = managed
		? savedPresetBody(managed[1], managed[2], clip.cells)
		: template
			? savedPresetBody(
					clip.source?.mode ??
						(bodiesWith(template).includes('mannequin') ? 'skeleton-v3' : 'template'),
					template,
					clip.cells
				)
			: undefined;
	return savedMoveAction(moveActions(preset?.body), clip);
}

export function savedMoveAction(
	actions: readonly MoveAction[],
	clip?: RigAnimation,
	origin?: ClipOrigin
) {
	if (!clip) return;
	for (const source of Object.values(clip.sources ?? {})) {
		if (source.motion?.startsWith('managed-template:') && drawnElsewhere(source, origin)) return;
		const native = savedCharacterActionTemplate(source.motion);
		if (native) return actions.find((action) => action.native === native);
		const managed = source.motion?.match(/^managed-(skeleton-v3|template):(.+)$/);
		// The mode names the body kind: a mannequin clip is never an animal's of the same name, nor the reverse.
		if (managed)
			return actions.find(
				(action) =>
					action.skeleton?.clip === managed[2] && skeletonPresetMode(action.skeleton) === managed[1]
			);
		if (source.motion === `authored:${clip.id}`)
			return actions.find((action) => action.authored && action.id === clip.id);
	}
	const template = savedTemplateClip(clip);
	if (template) return actions.find((action) => action.skeleton?.clip === template);
}
