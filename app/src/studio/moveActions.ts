import { skeletonCatalogs, type MoveActionGroup } from '../lib/pixellab/motionCatalog.ts';
import {
	CHARACTER_ACTION_TEMPLATES,
	MOVE_TEMPLATES,
	savedCharacterActionTemplate,
	type CharacterActionTemplate,
	type MoveTemplate
} from '../lib/pixellab/routes.ts';
import type { RigAnimation } from '../lib/rig/rig.ts';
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
};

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

export function moveActions(body: string | undefined): MoveAction[] {
	const options: MoveAction[] = [];
	for (const [key, action] of Object.entries(CHARACTER_ACTION_TEMPLATES)) {
		options.push({
			id: key,
			name: key,
			group: key === 'breathing-idle' ? 'rests' : action.loop ? 'movement' : 'combat',
			frames: action.frames,
			loop: action.loop,
			prompt: moveTemplatePrompt(key),
			native: key as CharacterActionTemplate
		});
	}
	const catalog = body && Object.hasOwn(skeletonCatalogs, body) ? skeletonCatalogs[body] : [];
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
	if (body === 'mannequin' || !body) {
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
		const common = entries.filter(({ native, authored }) => native || authored);
		const rest = entries.filter(({ native, authored }) => !native && !authored).sort(order);
		return entries.length ? [{ group, entries: [...common, ...rest] }] : [];
	});
}

export function actionModels(action: MoveAction): MoveAnimationModel[] {
	return [
		...(action.skeleton || action.authored ? (['skeleton-v3'] as const) : []),
		...(action.native ? (['pixminimax'] as const) : []),
		...(action.native && CHARACTER_ACTION_TEMPLATES[action.native].v3 ? (['v3'] as const) : [])
	];
}

/** The PixelLab template a clip was imported with, until any of its views is redrawn with a motion of its own. */
export const savedTemplateClip = (clip?: RigAnimation) =>
	Object.values(clip?.sources ?? {}).some((source) => source.motion)
		? undefined
		: clip?.source?.template_animation_id;

export function savedMoveAction(actions: readonly MoveAction[], clip?: RigAnimation) {
	if (!clip) return;
	for (const source of Object.values(clip.sources ?? {})) {
		const native = savedCharacterActionTemplate(source.motion);
		if (native) return actions.find((action) => action.native === native);
		const skeleton = source.motion?.match(/^managed-(?:skeleton-v3|template):(.+)$/)?.[1];
		if (skeleton) return actions.find((action) => action.skeleton?.clip === skeleton);
		if (source.motion === `authored:${clip.id}`)
			return actions.find((action) => action.authored && action.id === clip.id);
	}
	const template = savedTemplateClip(clip);
	if (template) return actions.find((action) => action.skeleton?.clip === template);
}
