import { beforeEach, expect, test, vi } from 'vitest';
import { equipmentFixture } from './equipment-fixture.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import {
	moveDeletionBlocked,
	pendingBodyMoveIds,
	removeMove,
	stateCaptureNameIssue,
	stateId,
	suggestedStateName
} from '../../src/studio/moveActions.svelte.ts';
import {
	actionModels,
	groupMoveActions,
	moveActions,
	savedClipAction,
	savedClipsBody,
	savedMoveAction
} from '../../src/studio/moveActions.ts';
import type { Provenance } from '../../src/lib/store/manifest.ts';
import type { RigAnimation } from '../../src/lib/rig/rig.ts';
import { moveLabel } from '../../src/studio/model.ts';
import { errorText, LocalizedError } from '../../src/lib/message.ts';
import {
	doc,
	store,
	gens,
	deletionBlocked,
	flushSave,
	openProject,
	pendingMoves,
	toast
} from '../../src/studio/state.svelte.ts';
import * as db from '../../src/lib/store/db.ts';

vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: 'project' },
	store: { project: null },
	gens: [],
	deletionBlocked: vi.fn(() => ''),
	duringCharacterEdit: <T>(write: () => Promise<T>) => write(),
	flushSave: vi.fn(),
	openProject: vi.fn(),
	pendingMoves: vi.fn(() => []),
	notifyLibraryChanged: vi.fn(),
	pushRecovery: vi.fn(),
	refreshRecentlyDeleted: vi.fn(),
	restoreDeleted: vi.fn(),
	toast: vi.fn()
}));
vi.mock('../../src/lib/store/db.ts', () => ({
	get: vi.fn(),
	update: vi.fn(),
	getBlob: vi.fn(),
	all: vi.fn(async () => [])
}));
vi.mock('../../src/studio/experience/riderPose.ts', () => ({ forgetRidingPose: vi.fn() }));

let record: StoredProject;
beforeEach(async () => {
	vi.clearAllMocks();
	vi.mocked(deletionBlocked).mockReturnValue('');
	vi.mocked(flushSave).mockResolvedValue(undefined);
	const project = await equipmentFixture();
	project.manifest.rig.animations.push({ ...project.manifest.rig.animations[0], id: 'walk' });
	for (const item of project.manifest.items)
		item.layers[0].cells!.walk = structuredClone(item.layers[0].cells!.rest);
	doc.id = 'project';
	store.project = project;
	gens.length = 0;
	record = {
		id: doc.id,
		savedAt: '',
		origin: 'studio',
		manifest: structuredClone(project.manifest),
		skeletons: { 'rest/south/0': {}, 'walk/south/0': {} },
		rigQa: { clips: { 'rest/south': {}, 'walk/south': {} } }
	};
	vi.mocked(db.get).mockImplementation(async () => structuredClone(record));
	vi.mocked(db.update).mockImplementation(async (_store, _id, update) => {
		record = update(record) as StoredProject;
		return record;
	});
});

test('removing a move saves rebased tracks and metadata, then reloads the selected character', async () => {
	const oldHash = record.manifest.rig.baseHash;
	await removeMove('walk');
	expect(record.manifest.rig.animations.map((move) => move.id)).toEqual(['rest']);
	expect(record.manifest.rig.baseHash).not.toBe(oldHash);
	expect(
		record.manifest.items.every((item) => item.baseHash === record.manifest.rig.baseHash)
	).toBe(true);
	expect(record.manifest.items.every((item) => !item.layers[0].cells!.walk)).toBe(true);
	expect(record.rigQa).toEqual({ clips: { 'rest/south': {} } });
	expect(Object.keys(record.skeletons!)).toEqual(['rest/south/0']);
	expect(record.savedAt).not.toBe('');
	expect(openProject).toHaveBeenCalledWith('project', { quiet: true });
});

test('removing a State confirms the State name instead of calling it a Move', async () => {
	record.manifest.rig.animations[1].kind = 'state';
	await removeMove('walk');
	expect(toast).toHaveBeenCalledWith({ key: 'state.removedName', vars: { name: 'Walk' } });
});

test('guarded Move removal refuses a dependency saved after the open character loaded', async () => {
	const before = structuredClone(record);
	record.manifest.items[1].standing = 'walk';
	vi.mocked(db.get).mockResolvedValueOnce(structuredClone(record));
	vi.mocked(db.update).mockImplementationOnce(
		async (
			_store,
			_id,
			update,
			_keys?: readonly string[],
			preserve?: (previous: StoredProject, trash: readonly unknown[]) => unknown
		) => {
			preserve?.(record, []);
			return update(record);
		}
	);
	await expect(removeMove('walk', () => {})).rejects.toMatchObject({
		translation: { key: 'moveRemoval.required' }
	});
	expect(record.manifest.rig.animations).toEqual(before.manifest.rig.animations);
	expect(record.manifest.items[1].standing).toBe('walk');
	expect(openProject).not.toHaveBeenCalled();
});

test('a State may use a built-in move name the character lacks, never an existing clip name', () => {
	const manifest = structuredClone(store.project!.manifest);
	manifest.rig.animations = manifest.rig.animations.filter(({ id }) => id !== 'walk');
	manifest.rig.animations.push({ ...manifest.rig.animations[0], id: 'default' });
	const issue = (name: string, reviews: string[] = []) =>
		stateCaptureNameIssue(manifest, stateId(name), reviews);
	expect([stateId('Walk'), stateId('Idle'), stateId('Slash'), stateId('Wave')]).toEqual([
		'state_walk',
		'state_idle',
		'state_slash',
		'wave'
	]);
	// Lists that only know the id still show the typed name; Default and Standing never pose as the Standing clip.
	expect(['state_walk', 'state_slash', 'state_standing'].map((id) => moveLabel(id))).toEqual([
		'Walk',
		'Slash',
		'State standing'
	]);
	expect(['Walk', 'Idle', 'Slash', 'Wave'].map((name) => issue(name))).toEqual(
		Array(4).fill(undefined)
	);
	const taken = 'stateCapture.takenName';
	// The Standing clip's id is default, and a Move under review or already added keeps its name.
	expect([issue('Standing'), issue('Default'), issue('Walk', ['walk'])]).toEqual([
		taken,
		taken,
		taken
	]);
	manifest.rig.animations.find(({ id }) => id === 'default')!.name = 'Pose';
	expect(issue('Pose')).toBe(taken);
	manifest.rig.animations.push({ ...manifest.rig.animations[0], id: 'walk' });
	expect(issue('Walk')).toBe(taken);
	manifest.rig.animations.push({ ...manifest.rig.animations[0], id: 'wave', name: 'Hello' });
	expect([issue('Hello'), issue('Wave')]).toEqual([taken, taken]);
});

test('State suggestions use the source or pose and skip saved and pending names after normalization', () => {
	const { manifest } = record;
	const [source, walk] = manifest.rig.animations;
	source.name = 'Camp rest';
	walk.name = 'Riding';
	const suggest = (idea?: string) =>
		suggestedStateName(manifest, source.id, ['camp-rest-pose', 'riding-2', 'state_idle'], idea);
	expect(suggest()).toBe('Camp rest pose 2');
	expect(suggest('riding')).toBe('Riding 3');
	expect(suggest('Idle')).toBe('Idle 2');
	expect(suggest('Arms crossed')).toBe('Arms crossed');
	expect(suggestedStateName(manifest, 'default', [])).toBe('Standing pose');
	vi.mocked(pendingMoves).mockReturnValueOnce([
		{ id: 'standing-pose' },
		{ id: 'standing-pose-2', itemsOnly: true }
	] as ReturnType<typeof pendingMoves>);
	expect(suggestedStateName(manifest, 'default', pendingBodyMoveIds(doc.id))).toBe(
		'Standing pose 2'
	);
});

test('move deletion protects the final move, demo, dependent standing designs, and paid drafts', async () => {
	store.project!.manifest.rig.animations = store.project!.manifest.rig.animations.slice(0, 1);
	expect(errorText(moveDeletionBlocked('rest'))).toMatch('at least one move');
	store.project!.manifest.rig.animations.push({
		...store.project!.manifest.rig.animations[0],
		id: 'walk'
	});
	doc.id = 'fixture:s2';
	expect(errorText(moveDeletionBlocked('walk'))).toMatch('The demo’s moves');
	doc.id = 'project';
	store.project!.manifest.items[1].standing = 'walk';
	expect(errorText(moveDeletionBlocked('walk'))).toMatch('standing move');
	delete store.project!.manifest.items[1].standing;
	store.project!.manifest.items[1].route = 'ea2-anchor';
	store.project!.manifest.items[1].anchorCell = 'walk/south/0';
	expect(errorText(moveDeletionBlocked('walk'))).toMatch('standing move');
	delete store.project!.manifest.items[1].anchorCell;
	gens.push({ phase: 'review', draft: { rigId: 'project' } } as (typeof gens)[number]);
	await expect(removeMove('walk')).rejects.toThrow('newly made items');
	expect(db.update).not.toHaveBeenCalled();
});

test('move deletion preserves Default even before any items need its standing reference', async () => {
	store.project!.manifest.rig.animations.push({
		...store.project!.manifest.rig.animations[0],
		id: 'default'
	});
	expect(errorText(moveDeletionBlocked('default'))).toMatch('standing views');
	await expect(removeMove('default')).rejects.toThrow('standing views');
	expect(db.update).not.toHaveBeenCalled();
});

test('move deletion rechecks blockers and refuses concurrent record edits without overwriting them', async () => {
	vi.mocked(flushSave).mockImplementationOnce(async () => {
		vi.mocked(deletionBlocked).mockReturnValue(
			new LocalizedError('Pending generation work', 'state.finishBeforeMoveRemoval')
		);
	});
	await expect(removeMove('walk')).rejects.toThrow('Pending generation work');
	expect(record.manifest.rig.animations).toHaveLength(2);
	vi.mocked(deletionBlocked).mockReturnValue('');
	vi.mocked(db.update).mockImplementationOnce(async (_store, _id, update) => {
		record.manifest.name = 'Newer name';
		return update(record);
	});
	await expect(removeMove('walk')).rejects.toThrow('changed before');
	expect(record.manifest.name).toBe('Newer name');
	expect(record.manifest.rig.animations).toHaveLength(2);
	expect(openProject).not.toHaveBeenCalled();
});

test('the picker lists every action once, with variations and saved moves apart', () => {
	for (const body of ['mannequin', 'cat', 'horse']) {
		const actions = moveActions(body);
		const groups = groupMoveActions(actions, new Set(['walk']));
		const listed = groups.flatMap(({ entries }) => entries.map(({ id }) => id));
		expect(listed.toSorted()).toEqual(actions.map(({ id }) => id).toSorted());
		expect(groups.at(-1)).toMatchObject({ group: 'redraw', entries: [{ id: 'walk' }] });
	}
	const groups = groupMoveActions(moveActions('mannequin'), new Set());
	const ids = (name: string) =>
		groups.find(({ group }) => group === name)!.entries.map(({ id }) => id);
	expect(ids('movement').slice(0, 3)).toEqual(['walk', 'run', 'sprint']);
	expect(ids('rests')).toContain('fight-stance-idle-8-frames');
	const variations = ids('variations');
	expect(variations).toContain('high-kick-7-frames');
	expect(variations.indexOf('walking-2')).toBeLessThan(variations.indexOf('walking-10'));
});

test('a rig without Skeleton V3 offers gaits and animal actions, and an animal clip matches only its own link', () => {
	const animal = moveActions('lion', false);
	const ids = animal.map(({ id }) => id);
	expect(new Set(ids).size).toBe(ids.length);
	expect(ids).toEqual(expect.arrayContaining(['walk', 'run', 'bite', 'howl', 'hurt']));
	expect(ids.filter((id) => /punch|kick$|uppercut|slash|cast/.test(id))).toEqual(['hind-kick']);
	expect(animal.some(({ skeleton, authored }) => skeleton || authored)).toBe(false);
	const bite = animal.find(({ id }) => id === 'bite')!;
	expect(actionModels(bite)).toEqual(['pixminimax', 'v3']);
	expect(
		groupMoveActions(animal, new Set(['hurt']))
			.flatMap(({ entries }) => entries)
			.map(({ id }) => id)
			.toSorted()
	).toEqual(ids.toSorted());
	expect(moveActions('mannequin').some(({ described }) => described)).toBe(false);

	const graze = {
		id: 'graze',
		cells: 7,
		loop: false,
		frames: [],
		sources: {
			south: {
				route: 'skeleton-v3',
				reference: 'sha256:start',
				motion: 'managed-template:eating',
				provenance: [0]
			}
		}
	} as unknown as RigAnimation;
	const provenance = [{ params: { character_id: 'drawn-by' } }] as unknown as Provenance[];
	const lion = moveActions('lion');
	expect(savedMoveAction(lion, graze, { link: 'drawn-by', provenance })?.id).toBe('eating');
	expect(savedMoveAction(lion, graze, { link: 'relinked', provenance })).toBeUndefined();
	// An animal clip never restores as the mannequin clip of the same name.
	const drink = (mode: string) =>
		({
			...graze,
			sources: { south: { ...graze.sources!.south!, motion: `managed-${mode}:drinking` } }
		}) as RigAnimation;
	const mannequin = moveActions('mannequin');
	expect(savedMoveAction(mannequin, drink('template'))).toBeUndefined();
	expect(savedMoveAction(mannequin, drink('skeleton-v3'))?.id).toBe('drinking');

	// Saved clips prove a body only when one body has them all, and only through the current link.
	const imported = {
		...graze,
		sources: {},
		source: { endpoint: '', template_animation_id: 'walking-8-frames' }
	};
	expect(savedClipsBody([imported as RigAnimation])).toBe('mannequin');
	expect(savedClipsBody([graze])).toBeUndefined();
	expect(savedClipsBody([drink('skeleton-v3')], { link: 'relinked', provenance })).toBeUndefined();
	expect(savedClipsBody([drink('skeleton-v3')], { link: 'drawn-by', provenance })).toBe(
		'mannequin'
	);

	// A copy starts from the action a clip was made with, whatever the current link or body can redraw.
	expect(savedClipAction(graze)?.id).toBe('eating');
	const animalDrink = savedClipAction(drink('template'))?.skeleton;
	expect(animalDrink?.clip).toBe('drinking');
	expect(animalDrink?.body).not.toBe('mannequin');
	expect(savedClipAction(drink('skeleton-v3'))?.skeleton?.body).toBe('mannequin');
	const backflip = {
		...graze,
		sources: {},
		source: { endpoint: '', mode: 'skeleton-v3', template_animation_id: 'backflip' }
	} as RigAnimation;
	expect(savedClipAction(backflip)?.id).toBe('backflip');
	// An import may name no mode: an animal-only clip is still that animal action.
	const howl = {
		...graze,
		id: 'howl',
		sources: {},
		source: { endpoint: '', template_animation_id: 'bark' }
	} as RigAnimation;
	expect(savedClipAction(howl)?.skeleton).toEqual({ body: 'dog', clip: 'bark' });
});
