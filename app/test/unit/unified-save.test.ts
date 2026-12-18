import { beforeAll, expect, test, vi } from 'vitest';
import { boundCarriedFit, unresolvedFittingScopes } from '../../src/lib/frames/body-fit-record.ts';
import {
	publishUnifiedFrameEdit,
	type UnifiedFrameCheckpoint,
	type UnifiedRasterEdit
} from '../../src/lib/frames/unified-save.ts';
import { restoreFrameEdit } from '../../src/lib/frames/restore-frame-edit.ts';
import { applyPlan, restoreOriginals } from '../../src/lib/frames/fix.ts';
import { bodyRecord } from '../../src/lib/frames/save.ts';
import { projectUnifiedEditor } from '../../src/lib/frames/unified-projection.ts';
import {
	unifiedDraftBinding,
	unifiedDraftContent,
	unifiedDraftStore
} from '../../src/lib/frames/unified-draft.ts';
import { sha256 } from '../../src/lib/image/hash.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { itemVariantVersionInput } from '../../src/lib/items/look-version.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import {
	baseHashOf,
	cellHash,
	DEFAULT_MOVE,
	storedCellHashes,
	type Sha256
} from '../../src/lib/rig/rig.ts';
import { validateBodyFitting } from '../../src/lib/store/body-fitting-archive.ts';
import * as db from '../../src/lib/store/db.ts';
import { loadProject, pngBlobs, type StoredProject } from '../../src/lib/store/project.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	workspaceCopy: true
}));

beforeAll(() => db.installWorkspaceCopy(new Map(), new Map()));

async function fixture(name: string) {
	const { manifest, images } = await equipmentFixture();
	const {
		rig,
		items: [body, hat]
	} = manifest;
	const bodyRows = body.layers[0].cells!;
	const hatRows = hat.layers[0].cells!;
	const bodyHash = bodyRows.rest.south![0]!;
	const hatHash = hatRows.rest.south![0]!;
	const originalBody = images.get(bodyHash)!;
	const baked = flipH(originalBody);
	const bakedHash = await cellHash(baked);
	images.set(bakedHash, baked);
	rig.directions.push({ id: 'north', mirrorOf: 'south' });
	rig.animations.push({
		id: 'walk',
		cells: 2,
		frames: [
			{ cell: 1, ms: 50 },
			{ cell: 0, ms: 70 },
			{ cell: 1, ms: 90 }
		],
		loop: true
	});
	bodyRows.rest.north = [bakedHash];
	bodyRows.walk = { south: [bodyHash, bodyHash] };
	hatRows.walk = { south: [hatHash, hatHash] };
	hat.coverage!.push('walk/south/0', 'walk/south/1');
	hat.layers.push({
		id: 'bg',
		role: 'bg',
		z: 5,
		cell: { w: 66, h: 64 },
		pivot: { x: 33, y: 56 },
		cells: { walk: { south: [null, null] } }
	});
	const record: StoredProject = {
		id: `rig-unified-${name}`,
		manifest,
		origin: 'studio',
		savedAt: '2026-11-30T00:00:00.000Z'
	};
	await db.updateCharacter(
		record.id,
		await pngBlobs(
			new Map([
				[bodyHash, originalBody],
				[hatHash, images.get(hatHash)!],
				[bakedHash, baked]
			])
		),
		() => record
	);

	const rest = structuredClone(originalBody);
	const walk = structuredClone(originalBody);
	const newHat = structuredClone(images.get(hatHash)!);
	const background = makeImg(66, 64);
	rest.data.set([10, name.charCodeAt(0), 30, 255], 4);
	walk.data.set([20, 30, 40, 255], 8);
	newHat.data.set([30, 40, 50, 255], 12);
	background.data.set([40, 50, 60, 255], 0);
	return {
		record,
		images,
		bakedHash,
		rest,
		walk,
		hatHash,
		newHat,
		background,
		edits: [
			{
				itemId: body.id,
				clip: 'rest',
				facing: 'south',
				cell: 0,
				pieces: new Map([['main', rest]])
			},
			{
				itemId: body.id,
				clip: 'walk',
				facing: 'south',
				cell: 1,
				pieces: new Map([['main', walk]])
			},
			{
				itemId: hat.id,
				clip: 'walk',
				facing: 'south',
				cell: 1,
				pieces: new Map([
					['main', newHat],
					['bg', background]
				])
			}
		] satisfies UnifiedRasterEdit[],
		read: async () => (await db.get<StoredProject>('projects', record.id))!
	};
}

test('publishes mixed native cells in one durable revision with replayable fitting and an exact checkpoint', async () => {
	const { record, images, edits, read, rest, walk, hatHash, newHat, background } =
		await fixture('mixed');
	const key = 'test-unified-mixed';
	const draft = { session: 'mine', revision: 'captured' };
	const peer = { session: 'another', revision: 'preserve' };
	const side = { key, drafts: [draft, peer], receipt: '' };
	await db.put('projects', key, side);
	const checkpoint: UnifiedFrameCheckpoint = {
		key,
		update(value) {
			const current = value as typeof side;
			if (
				!current.drafts.some(
					(entry) => entry.session === draft.session && entry.revision === draft.revision
				)
			)
				throw new Error('The owned snapshot changed.');
			return { ...current, drafts: [peer], receipt: 'mixed-save' };
		},
		isApplied: (records) =>
			records.some(
				(entry) =>
					(entry as typeof side)?.key === key && (entry as typeof side).receipt === 'mixed-save'
			)
	};
	const concurrent = structuredClone(record);
	concurrent.manifest.items[1].name = 'Travel hat';
	const editIdleCharacter = db.editIdleCharacter;
	const race = vi.spyOn(db, 'editIdleCharacter').mockImplementationOnce(async (...args) => {
		await db.put('projects', record.id, concurrent);
		return editIdleCharacter(...args);
	});
	const transform = vi.fn((_live: StoredProject, staged: StoredProject) => {
		staged.manifest.presets[0].name = 'Staged metadata';
	});
	const saved = await publishUnifiedFrameEdit(
		record,
		images,
		edits,
		'mixed-save',
		checkpoint,
		transform
	).finally(() => race.mockRestore());
	if (saved.status !== 'applied')
		throw new Error(saved.status, { cause: saved.status === 'conflict' ? saved.cause : undefined });
	const current = await read();
	const {
		rig,
		items: [body, hat]
	} = current.manifest;
	const [restHash, restMirror, walkHash, newHatHash, bgHash] = await Promise.all(
		[rest, flipH(rest), walk, newHat, background].map(cellHash)
	);
	expect(saved.change.before).toEqual(concurrent);
	expect(saved.change.after).toEqual(current);
	expect(current.manifest.presets[0].name).toBe('Staged metadata');
	expect(body.layers[0].cells!.rest).toEqual({ south: [restHash], north: [restMirror] });
	expect(body.layers[0].cells!.walk.south).toEqual([
		record.manifest.items[0].layers[0].cells!.walk.south![0],
		walkHash
	]);
	expect(body.layers[0].cells!.walk.north).toBeUndefined();
	expect(hat.name).toBe('Travel hat');
	expect(hat.layers[0].cells!.walk.south).toEqual([hatHash, newHatHash]);
	expect(hat.layers[1].cells!.walk.south).toEqual([null, bgHash]);
	expect(body.frameEdits?.map(({ anim }) => anim)).toEqual(['rest', 'walk']);
	expect(hat.frameEdits?.[0].frames).toHaveLength(1);
	expect(rig.baseHash).toBe(await baseHashOf(rig, storedCellHashes(rig, body.layers[0].cells)));
	const fitting = current.bodyFitting!;
	expect(boundCarriedFit(current.manifest, fitting, hat)).toBeDefined();
	expect(unresolvedFittingScopes(current.manifest, fitting, hat).map(({ key }) => key)).toContain(
		'walk/south/1'
	);
	expect(
		await validateBodyFitting(fitting, {
			manifest: current.manifest,
			images: new Map([...images, ...saved.images])
		})
	).toEqual(fitting);
	// Evidence recorded without its start replays the whole body history.
	expect(fitting.start).toBe(body.frameEdits![0].id);
	const { start: _start, ...whole } = fitting;
	expect(
		await validateBodyFitting(whole, {
			manifest: current.manifest,
			images: new Map([...images, ...saved.images])
		})
	).toEqual(whole);
	expect(await db.get('projects', key)).toEqual({ ...side, drafts: [peer], receipt: 'mixed-save' });

	expect(
		await publishUnifiedFrameEdit(
			record,
			images,
			[...edits].reverse(),
			'mixed-save',
			checkpoint,
			transform
		)
	).toEqual({ status: 'already-applied', revisionId: 'mixed-save' });
	expect(transform).toHaveBeenCalledTimes(1);
});

test('keeps Try on looks usable through body edits and Undo', async () => {
	const { record, images, edits, read } = await fixture('try-on');
	const [standingEdit, walkEdit, gearEdit] = edits;
	const plan = {
		spec: { slot: 'head' },
		cell: 'rest/south/0',
		aliases: [],
		batches: [],
		requestHash: 'paid',
		version: await sha256(itemVariantVersionInput(record, 'head'))
	};
	const batch = (finishedOn: string) => ({
		id: 'looks',
		plan,
		finishes: {
			look: { draft: { calls: [{ cells: [finishedOn] }], variation: { plan } } }
		}
	});
	const withLooks = (finishedOn = 'rest/south/0') =>
		({ ...record, itemVariations: { looks: batch(finishedOn) } }) as unknown as StoredProject;
	const save = async (
		before: StoredProject,
		edit: UnifiedRasterEdit[],
		transform?: Parameters<typeof publishUnifiedFrameEdit>[5]
	) => {
		await db.put('projects', record.id, before);
		const name = crypto.randomUUID();
		const saved = await publishUnifiedFrameEdit(before, images, edit, name, undefined, transform);
		if (saved.status !== 'applied') throw new Error(saved.status);
		const after = await read();
		return { saved, after, looks: after.itemVariations!.looks };
	};

	// Touching up a move the looks never used leaves them current, paid finishes included.
	const before = withLooks();
	const unrelated = await save(before, [walkEdit]);
	expect(unrelated.looks.directionSource).toBeUndefined();
	const version = await sha256(itemVariantVersionInput(unrelated.after, 'head'));
	expect(version).not.toBe(plan.version);
	expect(unrelated.looks.plan).toEqual({ ...plan, version });
	expect(unrelated.looks.finishes.look.draft.variation!.plan.version).toBe(version);
	expect(await restoreFrameEdit(unrelated.after, before, new Map())).toBe('applied');
	expect((await read()).itemVariations).toEqual(before.itemVariations);

	// Looks drawn on the edited frame, or on its joints, keep the body they were made for.
	const kept = { manifest: expect.objectContaining({ rig: record.manifest.rig }) };
	const standing = await save(before, [standingEdit]);
	expect(standing.looks).toMatchObject({ plan, directionSource: kept });
	expect(await restoreFrameEdit(standing.after, before, new Map())).toBe('applied');
	expect((await read()).itemVariations).toEqual(before.itemVariations);
	const guide = await save(before, [], (_live, staged) => {
		staged.skeletons = { 'rest/south/0': { NOSE: { x: 30, y: 25, z: 0 } } };
	});
	expect(guide.looks).toMatchObject({ plan, directionSource: kept });
	const finishedOnWalk = await save(withLooks('walk/south/1'), [walkEdit]);
	expect(finishedOnWalk.looks).toMatchObject({ plan, directionSource: kept });

	const gear = await save(before, [gearEdit]);
	expect(gear.after.itemVariations).toEqual(before.itemVariations);
});

test('refuses a mixed save after a native binding changes or the checkpoint is taken over', async () => {
	const { record, images, edits, read, rest } = await fixture('conflict');
	const peer = { owner: 'peer' };
	const key = 'test-unified-takeover';
	await db.put('projects', key, peer);
	const changed = structuredClone(record);
	changed.manifest.items[1].layers[1].pivot!.x++;
	await db.put('projects', record.id, changed);
	expect((await publishUnifiedFrameEdit(record, images, edits, 'stale-binding')).status).toBe(
		'conflict'
	);
	expect(await read()).toEqual(changed);

	await db.put('projects', record.id, record);
	const cause = new Error('Draft ownership changed.');
	expect(
		await publishUnifiedFrameEdit(record, images, edits, 'owned-write', {
			key,
			update() {
				throw cause;
			}
		})
	).toEqual({ status: 'conflict', cause });
	expect(await read()).toEqual(record);
	expect(await db.getBlob((await cellHash(rest)).slice(7))).toBeUndefined();
	expect(await db.get('projects', key)).toEqual(peer);
});

test('keeps independent mirror ownership through reopening, draft recovery, and another save', async () => {
	const { record, images, edits, read, hatHash, newHat, background } =
		await fixture('mirror-owner');
	const rows = (project: StoredProject) =>
		project.manifest.items[1].layers.map((l) => l.cells!.walk);
	const linked = flipH(images.get(hatHash)!);
	const independent = flipH(newHat);
	const linkedHash = await cellHash(linked);
	const independentHash = await cellHash(independent);
	const originalMirrors = new Map([
		[linkedHash, linked],
		[independentHash, independent]
	]);
	rows(record)[0].north = [linkedHash, independentHash];
	record.manifest.items[1].coverage!.push('walk/north/0', 'walk/north/1');
	await db.updateCharacter(record.id, await pngBlobs(originalMirrors), () => record);
	const session = { manifest: record.manifest, images: new Map([...images, ...originalMirrors]) };
	const gear = edits[2];
	const paint = (main: Img) =>
		[0, 1].map((cell) => ({
			...gear,
			cell,
			pieces: new Map([
				['main', main],
				['bg', background]
			])
		}));
	const first = await publishUnifiedFrameEdit(
		record,
		session.images,
		paint(newHat),
		'mirror-first',
		undefined,
		undefined,
		session
	);
	if (first.status !== 'applied')
		throw new Error(first.status, { cause: first.status === 'conflict' ? first.cause : undefined });
	const accepted = await read();
	expect(rows(accepted)[0].north).toEqual([independentHash, independentHash]);
	expect(rows(accepted)[1].north).toBeUndefined();
	expect(accepted.manifest.items[1].layers[0].independentMirrors).toEqual({
		'walk/north/1': independentHash
	});

	const nextHat = structuredClone(newHat);
	nextHat.data.set([60, 70, 80, 255], 12);
	const acceptedImages = new Map([...session.images, ...first.images]);
	const drafts = unifiedDraftStore(record.id);
	const binding = await unifiedDraftBinding(accepted);
	const draft = await drafts.write(binding, { edits: paint(nextHat), joints: {} });
	const restored = await unifiedDraftStore(record.id).resume(binding, draft);
	const reopened = projectUnifiedEditor(
		{ manifest: accepted.manifest, images: acceptedImages },
		{
			projectId: record.id,
			itemId: gear.itemId,
			clip: 'walk',
			facing: 'north',
			occurrence: 0,
			tool: 'pencil'
		},
		{ restored: restored.edits }
	);
	const bound = reopened.bind({
		sessionId: 'reopened-mirror',
		frames: Object.fromEntries(reopened.session.frames.map(({ key }) => [key, key])),
		layers: Object.fromEntries(reopened.session.layers.map(({ key }) => [key, key]))
	});
	expect(bound.linkedTarget(reopened.initial, bound.target(reopened.initial, 0)!)).toBe(false);
	expect(bound.linkedTarget(reopened.initial, bound.target(reopened.initial, 1)!)).toBe(true);
	const saveAgain = () =>
		publishUnifiedFrameEdit(accepted, acceptedImages, restored.edits, 'mirror-second');
	const concurrent = structuredClone(accepted);
	delete concurrent.manifest.items[1].layers[0].independentMirrors;
	await db.put('projects', record.id, concurrent);
	expect(
		(await publishUnifiedFrameEdit(record, session.images, paint(newHat), 'mirror-first')).status
	).toBe('conflict');
	expect((await saveAgain()).status).toBe('conflict');
	expect(await read()).toEqual(concurrent);
	await db.put('projects', record.id, accepted);
	const second = await saveAgain();
	if (second.status !== 'applied')
		throw new Error(second.status, {
			cause: second.status === 'conflict' ? second.cause : undefined
		});
	const [main, back] = rows(await read());
	const nextHash = await cellHash(nextHat);
	expect(main.south).toEqual([nextHash, nextHash]);
	expect(main.north).toEqual([await cellHash(flipH(nextHat)), independentHash]);
	expect(back.north).toBeUndefined();

	const latest = await read();
	const latestImages = new Map([...acceptedImages, ...second.images]);
	const mirroredBackground = flipH(background);
	const backgroundHash = await cellHash(mirroredBackground);
	latestImages.set(backgroundHash, mirroredBackground);
	rows(latest)[1].north = [backgroundHash, backgroundHash];
	await db.updateCharacter(
		latest.id,
		await pngBlobs(new Map([[backgroundHash, mirroredBackground]])),
		() => latest
	);
	const changedBackground = structuredClone(background);
	changedBackground.data.set([40, 50, 60, 255], 4);
	const sourceEdit = paint(newHat)[1];
	sourceEdit.pieces.set('bg', changedBackground);
	const separateEdit = {
		...gear,
		facing: 'north' as const,
		cell: 1,
		pieces: new Map([['main', flipH(images.get(hatHash)!)]])
	};
	const mixed = () =>
		publishUnifiedFrameEdit(latest, latestImages, [sourceEdit, separateEdit], 'both-facings');
	const result = await mixed();
	if (result.status !== 'applied')
		throw new Error(result.status, {
			cause: result.status === 'conflict' ? result.cause : undefined
		});
	const edited = await read();
	expect(rows(edited)[0].south![1]).toBe(await cellHash(newHat));
	expect(rows(edited)[0].north![1]).toBe(linkedHash);
	expect(rows(edited)[1].north![1]).toBe(await cellHash(flipH(changedBackground)));
	expect(edited.manifest.items[1].layers[0].independentMirrors?.['walk/north/1']).toBe(linkedHash);
	expect((await mixed()).status).toBe('already-applied');
});

test('keeps pending fitting after editing carried gear and replays its changed binding', async () => {
	const { record, images, edits, read, newHat, background } = await fixture('pending');
	const bodyOnly = await publishUnifiedFrameEdit(record, images, edits.slice(0, 2), 'body-first');
	if (bodyOnly.status !== 'applied') throw new Error(bodyOnly.status);
	const beforeGear = await read();
	const currentImages = new Map([...images, ...bodyOnly.images]);
	const reopen = projectUnifiedEditor(
		{ manifest: beforeGear.manifest, images: currentImages },
		{
			projectId: record.id,
			itemId: 'hat',
			clip: 'walk',
			facing: 'south',
			occurrence: 0,
			tool: 'move'
		},
		{ bodyFitting: beforeGear.bodyFitting }
	);
	expect(
		reopen.session.layers.some(({ name }) => name?.startsWith(beforeGear.manifest.items[1].name))
	).toBe(true);
	const gear = await publishUnifiedFrameEdit(
		beforeGear,
		currentImages,
		edits.slice(2),
		'gear-second'
	);
	if (gear.status !== 'applied')
		throw new Error(gear.status, { cause: gear.status === 'conflict' ? gear.cause : undefined });
	const current = await read();
	const hat = current.manifest.items[1];
	expect(hat.layers.map((layer) => layer.cells!.walk.south![1])).toEqual(
		await Promise.all([newHat, background].map(cellHash))
	);
	const scopes = unresolvedFittingScopes(current.manifest, current.bodyFitting!, hat);
	expect(scopes).toEqual(
		unresolvedFittingScopes(
			beforeGear.manifest,
			beforeGear.bodyFitting!,
			beforeGear.manifest.items[1]
		)
	);
	expect(scopes.some(({ key }) => key === 'walk/south/1')).toBe(true);
	expect(
		await validateBodyFitting(current.bodyFitting, {
			manifest: current.manifest,
			images: new Map([...currentImages, ...gear.images])
		})
	).toEqual(current.bodyFitting);
});

test('edits a stowed look as its own layer of the Standing frame, apart from the hand art and its history', async () => {
	const { manifest, images } = await equipmentFixture();
	const hat = manifest.items[1];
	const handHash = hat.layers[0].cells!.rest.south![0]!;
	const look = makeImg(64, 64);
	look.data.set([200, 10, 10, 255], (30 * 64 + 30) * 4);
	const lookHash = await cellHash(look);
	images.set(lookHash, look);
	hat.stow = {
		target: 'back',
		layer: { id: 'stow', role: 'stow_back', z: 130, cells: { rest: { south: [lookHash] } } },
		checks: { south: ['detached'], east: ['length'] },
		provenance: []
	};
	const record: StoredProject = {
		id: 'rig-unified-stow',
		manifest,
		origin: 'studio',
		savedAt: '2026-12-07T00:00:00.000Z'
	};
	await db.updateCharacter(record.id, await pngBlobs(images as Map<Sha256, Img>), () => record);

	// Opened on the look, it is the target and shows; the item's hand art starts hidden.
	const { session } = projectUnifiedEditor(
		{ manifest: record.manifest, images },
		{
			projectId: record.id,
			itemId: 'hat',
			clip: 'rest',
			facing: 'south',
			occurrence: 0,
			tool: 'pencil',
			layerId: 'stow'
		}
	);
	// a thin stowed look draws at z 6 from the front (a wide one, at 5, hangs behind it)
	const stowKey = JSON.stringify(['hat', 'stow', 6]);
	expect(session.target?.layer).toBe(stowKey);
	const visible = Object.fromEntries(session.layers.map(({ key, visible }) => [key, visible]));
	expect(visible[stowKey]).toBe(true);
	expect(visible[JSON.stringify(['hat', 'main', 130])]).toBe(false);

	const edited = structuredClone(look);
	edited.data.set([10, 200, 10, 255], (31 * 64 + 30) * 4);
	const saved = await publishUnifiedFrameEdit(
		record,
		images,
		[
			{
				itemId: 'hat',
				clip: 'rest',
				facing: 'south',
				cell: 0,
				pieces: new Map([
					['main', images.get(handHash)!],
					['stow', edited]
				])
			}
		],
		'stow-save'
	);
	if (saved.status !== 'applied')
		throw new Error(saved.status, { cause: saved.status === 'conflict' ? saved.cause : undefined });
	const current = (await db.get<StoredProject>('projects', record.id))!;
	const savedHat = current.manifest.items[1];
	const editedHash = await cellHash(edited);
	expect(savedHat.layers[0].cells!.rest.south).toEqual([handHash]);
	expect(savedHat.stow!.layer.cells!.rest.south).toEqual([editedHash]);
	// The edited facing's checks are run again (a hat cannot be checked as held art, so its stale flags go); the
	// other facing keeps its own.
	expect(savedHat.stow!.checks).toEqual({ east: ['length'] });
	expect(savedHat.frameEdits![0].frames[0].layers).toEqual([
		{ id: 'main', before: handHash, after: handHash },
		{ id: 'stow', before: lookHash, after: editedHash }
	]);
	// Restoring originals puts the look back without touching the hand layer.
	const restored = restoreOriginals(current.manifest, savedHat)!;
	expect(restored.item.stow!.layer.cells!.rest.south).toEqual([lookHash]);
	expect(restored.item.layers[0].cells!.rest.south).toEqual([handHash]);
	expect(restored.writes).toContainEqual({ layer: 'stow', hash: lookHash });
});

test('saves an edit to an item whose stored stowed look is damaged, which the editor opens without', async () => {
	const { manifest, images } = await equipmentFixture();
	const handHash = manifest.items[1].layers[0].cells!.rest.south![0]!;
	(manifest.items[1] as { stow?: unknown }).stow = { broken: true };
	const record: StoredProject = {
		id: 'rig-damaged-stow',
		manifest,
		origin: 'studio',
		savedAt: '2026-12-07T00:00:00.000Z'
	};
	await db.updateCharacter(record.id, await pngBlobs(images as Map<Sha256, Img>), () => record);
	const opened = await loadProject(record.id);
	expect(opened.rec.manifest.items[1]).not.toHaveProperty('stow');

	const edited = structuredClone(images.get(handHash)!);
	edited.data.set([10, 200, 10, 255], (31 * 64 + 30) * 4);
	const saved = await publishUnifiedFrameEdit(
		opened.rec,
		opened.project.images,
		[
			{
				itemId: 'hat',
				clip: 'rest',
				facing: 'south',
				cell: 0,
				pieces: new Map([['main', edited]])
			}
		],
		'damaged-stow-save',
		undefined,
		(live) => {
			if (unifiedDraftContent(live) !== unifiedDraftContent(opened.rec))
				throw new Error('The editor would refuse this save.');
		}
	);
	if (saved.status !== 'applied')
		throw new Error(saved.status, { cause: saved.status === 'conflict' ? saved.cause : undefined });
	const current = (await db.get<StoredProject>('projects', record.id))!;
	expect(current.manifest.items[1].layers[0].cells!.rest.south).toEqual([await cellHash(edited)]);
	expect(current.manifest.items[1].stow).toEqual({ broken: true });
});

/** A body change saved outside fitting evidence, as Fix frames does: one recorded edit of `anim`'s south cell 0. */
async function untrackedBodyEdit(record: StoredProject, anim: string, image: Img) {
	const after = await cellHash(image);
	const body = record.manifest.items[0];
	const before = body.layers[0].cells![anim].south![0] ?? null;
	const item = applyPlan(
		{ manifest: record.manifest, images: new Map([[after, image]]) },
		{
			itemId: body.id,
			anim,
			changed: [{ dir: 'south', cell: 0, layers: [{ id: 'main', before, after }] }],
			images: new Map([[after, image]]),
			softAlpha: 0,
			newColors: 0,
			notes: []
		},
		crypto.randomUUID()
	);
	const next = await bodyRecord(record, item);
	await db.updateCharacter(next.id, await pngBlobs(new Map([[after, image]])), () => next);
	return next;
}

const painted = (source: Img, rgb: [number, number, number]) => {
	const image = structuredClone(source);
	image.data.set([...rgb, 255], (40 * 64 + 30) * 4);
	return image;
};

test('starts body fitting at its first edit, over any earlier body history', async () => {
	const { record, images, edits, read } = await fixture('history');
	const { rig, items } = record.manifest;
	const bodyHash = items[0].layers[0].cells!.rest.south![0]!;
	const body = images.get(bodyHash)!;
	rig.animations.push(
		{ id: DEFAULT_MOVE, cells: 1, frames: [{ cell: 0, ms: 100 }], loop: true },
		{ id: 'kept', cells: 1, frames: [{ cell: 0, ms: 100 }], loop: true },
		{ id: 'gone', cells: 1, frames: [{ cell: 0, ms: 100 }], loop: true }
	);
	for (const move of [DEFAULT_MOVE, 'kept', 'gone'])
		items[0].layers[0].cells![move] = { south: [bodyHash] };
	rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, items[0].layers[0].cells));
	for (const item of items) item.baseHash = rig.baseHash;
	let older = record;
	for (const [move, rgb] of [
		[DEFAULT_MOVE, [1, 2, 3]],
		['kept', [4, 5, 6]],
		['gone', [7, 8, 9]]
	] as const)
		older = await untrackedBodyEdit(older, move, painted(body, [...rgb]));
	// Deleting a move or a direction leaves its history entries and frames behind.
	older.manifest.items[0].frameEdits![0].frames.push({
		...older.manifest.items[0].frameEdits![0].frames[0],
		dir: 'east'
	});
	older.manifest.rig.animations = older.manifest.rig.animations.filter(({ id }) => id !== 'gone');
	delete older.manifest.items[0].layers[0].cells!.gone;
	const baseHash = await baseHashOf(
		older.manifest.rig,
		storedCellHashes(older.manifest.rig, older.manifest.items[0].layers[0].cells)
	);
	for (const item of older.manifest.items) item.baseHash = baseHash;
	older.manifest.rig.baseHash = baseHash;
	await db.put('projects', older.id, older);

	const first = await publishUnifiedFrameEdit(older, images, [edits[1]], 'after-history');
	if (first.status !== 'applied')
		throw new Error(first.status, { cause: first.status === 'conflict' ? first.cause : undefined });
	const current = await read();
	const history = current.manifest.items[0].frameEdits!;
	expect(history.map(({ anim }) => anim)).toEqual([DEFAULT_MOVE, 'kept', 'gone', 'walk']);
	const fitting = current.bodyFitting!;
	expect(fitting.start).toBe(history.at(-1)!.id);
	const project = { manifest: current.manifest, images: new Map([...images, ...first.images]) };
	expect(await validateBodyFitting(fitting, project)).toEqual(fitting);
	// Evidence claiming a start the history lacks is refused.
	expect(await validateBodyFitting({ ...fitting, start: 'elsewhere' }, project)).toBeUndefined();
});
