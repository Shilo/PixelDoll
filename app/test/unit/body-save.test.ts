import { beforeAll, expect, test, vi } from 'vitest';
import { bodyEditorFrame } from '../../src/lib/frames/body-editor.ts';
import { isBodyGuideInvalidated } from '../../src/lib/frames/body-fit-record.ts';
import { publishUnifiedFrameEdit } from '../../src/lib/frames/unified-save.ts';
import { editedHistory } from '../../src/lib/frames/history.ts';
import { decodePng } from '../../src/lib/image/png.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { baseHashOf, cellHash, DEFAULT_MOVE, storedCellHashes } from '../../src/lib/rig/rig.ts';
import { restoreFrameEdit } from '../../src/lib/frames/restore-frame-edit.ts';
import * as db from '../../src/lib/store/db.ts';
import type { Sha256 } from '../../src/lib/store/manifest.ts';
import { pngBlobs, type StoredProject } from '../../src/lib/store/project.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	workspaceCopy: true
}));

beforeAll(() => db.installWorkspaceCopy(new Map(), new Map()));

const skeleton = { NECK: { x: 28, y: 12, z: 0 } };
const pose = (x: number) => LABELS.map((label) => ({ label, x, y: 0.5 }));

let editShade = 0;

async function fixture(
	suffix: string,
	mirror: 'virtual' | 'changed' | 'matching' = 'virtual',
	independent = false
) {
	const { manifest, images } = await equipmentFixture();
	const { rig, items } = manifest;
	const [body, hat] = items;
	const source = body.layers[0].cells!.rest.south![0]!;
	const before = images.get(source)!;
	const after = structuredClone(before);
	after.data.set([125, ++editShade, 210, 255], (20 * 64 + 30) * 4);
	const afterHash = await cellHash(after);
	const reflected = flipH(mirror === 'matching' ? after : before);
	const mirrorHash = await cellHash(reflected);
	const bakedHash = await cellHash(flipH(after));
	images.set(mirrorHash, reflected);

	rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	rig.animations.push({
		id: 'crouch',
		cells: 1,
		frames: [{ cell: 0, ms: 100 }],
		loop: true,
		sources: {
			east: {
				route: 'skeleton-v3',
				reference: source,
				keypoints: [pose(0.4)],
				measured: [pose(0.5)],
				provenance: []
			},
			...(independent && {
				west: {
					route: 'import' as const,
					reference: mirrorHash,
					keypoints: [pose(0.6)],
					measured: [pose(0.7)],
					provenance: []
				}
			})
		},
		seatPoints: {
			east: { body: source, source: 'east', x: 24, y: 20 },
			west: {
				body: mirror === 'virtual' ? source : mirrorHash,
				source: mirror === 'virtual' ? 'east' : 'west',
				x: 40,
				y: 20
			}
		}
	});
	rig.animations.push({ id: 'walk', cells: 2, frames: [{ cell: 1, ms: 90 }], loop: true });
	rig.anchors = {
		hip: {
			crouch: { east: [[24, 20]] },
			walk: {
				east: [
					[22, 18],
					[23, 19]
				]
			}
		},
		head: { crouch: { west: [[40, 10]] } }
	};
	body.layers[0].cells!.crouch = {
		east: [source],
		...(mirror !== 'virtual' && { west: [mirrorHash] })
	};
	body.layers[0].cells!.walk = { east: [source, source] };
	hat.layers[0].cells!.crouch = { east: [hat.layers[0].cells!.rest.south![0]] };
	hat.coverage!.push('crouch/east/0');
	hat.baseCut = { crouch: { east: [[17]] } };

	rig.baseHash =
		body.baseHash =
		hat.baseHash =
			await baseHashOf(rig, storedCellHashes(rig, body.layers[0].cells));

	const id = `rig-body-save-${suffix}`;
	const target = { clip: 'crouch', direction: 'east', cell: 0 } as const;
	const record: StoredProject = {
		id,
		manifest,
		origin: 'studio',
		savedAt: '2026-11-30T00:00:00.000Z',
		skeletons: { 'crouch/east/0': skeleton, 'crouch/west/0': skeleton, 'walk/east/1': skeleton }
	};
	await db.updateCharacter(id, await pngBlobs(images as Map<Sha256, typeof before>), () => record);
	const read = async () => (await db.get<StoredProject>('projects', id))!;
	const write = (project: StoredProject) => db.put('projects', id, project);
	const prepare = (checkpoint?: db.CharacterCheckpoint) => ({
		publish: () =>
			publishUnifiedFrameEdit(
				record,
				images,
				[
					{
						itemId: body.id,
						clip: target.clip,
						facing: target.direction,
						cell: target.cell,
						pieces: new Map([['main', after]])
					}
				],
				'body-r1',
				checkpoint
			)
	});
	const blob = () => db.getBlob(afterHash.slice(7));
	return {
		record,
		read,
		write,
		prepare,
		blob,
		after,
		source,
		afterHash,
		bakedHash,
		mirrorHash,
		target,
		images
	};
}

test('validates and saves a captured Body cel in the workspace copy', async () => {
	const { record, read, images } = await fixture('editor', 'changed');
	const intent = {
		itemId: record.manifest.rig.baseItem,
		clip: 'crouch',
		facing: 'east',
		cell: 0
	} as const;
	const project = { manifest: record.manifest, images };
	expect(bodyEditorFrame(project, { ...intent, facing: 'west' })).toBeUndefined();
	expect(bodyEditorFrame(project, { ...intent, clip: DEFAULT_MOVE })).toBeUndefined();
	expect(bodyEditorFrame(project, { ...intent, cell: 1 })).toBeUndefined();
	const [{ image }] = bodyEditorFrame(project, intent)!.parts;
	const changed = { ...image, data: image.data.slice() };
	const write = (art: typeof image, revision: string) =>
		publishUnifiedFrameEdit(
			record,
			images,
			[{ ...intent, pieces: new Map([['main', art]]) }],
			revision
		);
	expect(await write(image, 'unchanged')).toEqual({ status: 'unchanged' });
	const painted = changed.data.findIndex((value, index) => index % 4 === 3 && value !== 0);
	expect(painted).toBeGreaterThanOrEqual(3);
	changed.data.copyWithin(painted + 1, painted - 3, painted + 1);
	const saved = await write(changed, 'editor-r1');
	if (saved.status !== 'applied') throw new Error(saved.status);
	const current = await read();
	const hash = await cellHash(changed);
	expect(current.manifest.items[0].layers[0].cells?.crouch.east).toEqual([hash]);
	expect(saved.change.before).toEqual(record);
	expect(saved.change.after).toEqual(current);
	expect(current.bodyFitting?.carried[0].pending.map(({ key }) => key)).toEqual([
		'crouch/east/0',
		'crouch/west/0'
	]);
	expect(
		await restoreFrameEdit(saved.change.after, saved.change.before, new Map(saved.change.blobs))
	).toBe('applied');
	expect(await read()).toEqual(record);
});

test('publishes native art, history, carried fit and an exact side checkpoint atomically', async () => {
	const { record, read, write, prepare, blob, source, after, afterHash, bakedHash, mirrorHash } =
		await fixture('commit', 'changed');
	const key = 'body-save-drafts';
	const draft = { id: 'mine', revision: 3, target: 'crouch/east/0' };
	const peer = { id: 'peer', revision: 1, target: 'crouch/east/0' };
	await db.put('projects', key, [draft, peer]);
	const checkpoint = {
		key,
		update(value: unknown) {
			const latest = value as (typeof draft)[];
			if (latest[0].id !== draft.id || latest[0].revision !== draft.revision)
				throw new Error('checkpoint conflict');
			return latest.slice(1);
		}
	};
	const prepared = await prepare(checkpoint);
	const concurrent = structuredClone(record);
	concurrent.manifest.presets[0].name = 'Travel outfit';
	concurrent.manifest.items[1].name = 'Renamed hat';
	concurrent.manifest.rig.animations[0].name = 'Renamed clip';
	const edit = db.editIdleCharacter;
	const race = vi.spyOn(db, 'editIdleCharacter').mockImplementationOnce(async (...args) => {
		await write(concurrent);
		return edit(...args);
	});

	const saved = await prepared.publish().finally(() => race.mockRestore());
	if (saved.status !== 'applied') throw new Error(saved.status);
	const result = await read();
	const [body, hat] = result.manifest.items;
	expect(saved.change.before).toEqual(concurrent);
	expect(saved.change.after).toEqual(result);
	expect(saved.change.blobs.get(afterHash.slice(7))?.type).toBe('image/png');
	expect(await decodePng((await blob())!)).toEqual(after);
	expect(await db.getBlob(bakedHash.slice(7))).toBeInstanceOf(Blob);
	expect(body.layers[0].cells!.crouch).toEqual({ east: [afterHash], west: [bakedHash] });
	expect(editedHistory(result.manifest, body).map(({ latest }) => latest.layers[0])).toEqual([
		{ id: 'main', before: source, after: afterHash },
		{ id: 'main', before: mirrorHash, after: bakedHash }
	]);
	expect(await db.getBlob(source.slice(7))).toBeInstanceOf(Blob);
	expect(hat).toEqual(concurrent.manifest.items[1]);
	expect(result.manifest.presets[0].name).toBe('Travel outfit');
	expect(result.manifest.rig.animations[0].name).toBe('Renamed clip');
	expect(result.bodyFitting?.carried[0].pending.map(({ key }) => key)).toEqual([
		'crouch/east/0',
		'crouch/west/0'
	]);
	expect(saved.invalidatedGuides).toEqual([
		{
			key: 'crouch/east/0',
			skeleton: true,
			poseSource: 'crouch/east/0',
			anchors: [{ anchor: 'hip', source: 'crouch/east/0' }],
			reviewedSeat: true
		},
		{
			key: 'crouch/west/0',
			skeleton: true,
			poseSource: 'crouch/east/0',
			anchors: [
				{ anchor: 'head', source: 'crouch/west/0' },
				{ anchor: 'hip', source: 'crouch/east/0' }
			],
			reviewedSeat: true
		}
	]);
	const { rig } = result.manifest;
	expect(result.skeletons).toEqual({ 'walk/east/1': skeleton });
	expect(rig.anchors?.hip?.crouch.east?.[0]).toBeUndefined();
	expect(rig.anchors?.head?.crouch.west?.[0]).toBeUndefined();
	expect(rig.anchors?.hip?.walk).toEqual(concurrent.manifest.rig.anchors?.hip?.walk);
	expect(rig.animations[1].sources).toEqual(concurrent.manifest.rig.animations[1].sources);
	expect(rig.animations[1].seatPoints).toEqual({});
	expect(await db.get('projects', key)).toEqual([peer]);
});

test('marks a virtual mirror and preserves a proven seat on a matching baked mirror', async () => {
	const virtual = await fixture('virtual-mirror');
	const first = await (await virtual.prepare()).publish();
	if (first.status !== 'applied') throw new Error(first.status);
	expect(first.invalidatedGuides.map(({ key }) => key)).toEqual(['crouch/east/0', 'crouch/west/0']);
	expect(first.change.after.manifest.items[0].layers[0].cells!.crouch.west).toBeUndefined();
	expect(await db.getBlob(virtual.bakedHash.slice(7))).toBeUndefined();

	const matching = await fixture('already-matching', 'matching');
	const second = await (await matching.prepare()).publish();
	if (second.status !== 'applied') throw new Error(second.status);
	expect(second.invalidatedGuides[1]).toEqual({
		key: 'crouch/west/0',
		skeleton: true,
		poseSource: 'crouch/east/0',
		anchors: [{ anchor: 'hip', source: 'crouch/east/0' }],
		reviewedSeat: false
	});
	expect(second.change.after.manifest.rig.anchors?.head?.crouch.west?.[0]).toEqual([40, 10]);
	expect(second.change.after.manifest.rig.animations[1].seatPoints?.west).toEqual(
		matching.record.manifest.rig.animations[1].seatPoints?.west
	);
	expect(second.change.after.manifest.items[0].frameEdits?.[0].frames).toHaveLength(1);
});

test.each(['virtual', 'changed', 'matching', 'independent', 'independent-changed'] as const)(
	'persists effective guides by native address for a %s mirror',
	async (kind) => {
		const independent = kind.startsWith('independent');
		const mirror =
			kind === 'independent' ? 'matching' : kind === 'independent-changed' ? 'changed' : kind;
		const { record, prepare, read } = await fixture(`guide-${kind}`, mirror, independent);
		const save = await (await prepare()).publish();
		expect(save.status).toBe('applied');
		const { manifest, bodyFitting, skeletons } = await read();
		const east = 'crouch/east/0';
		const west = 'crouch/west/0';
		const preserved = kind === 'independent';
		expect(isBodyGuideInvalidated(manifest, bodyFitting, east, 'skeleton')).toBe(true);
		expect(isBodyGuideInvalidated(manifest, bodyFitting, west, 'skeleton')).toBe(!preserved);
		expect(isBodyGuideInvalidated(manifest, bodyFitting, east, 'pose', east)).toBe(true);
		const externallyChanged = structuredClone(manifest);
		const body = externallyChanged.items.find(({ id }) => id === manifest.rig.baseItem)!;
		body.layers[0].cells!.crouch.east![0] = null;
		expect(isBodyGuideInvalidated(externallyChanged, bodyFitting, east, 'pose', east)).toBe(true);
		expect(
			isBodyGuideInvalidated(manifest, bodyFitting, west, 'pose', independent ? west : east)
		).toBe(!preserved);
		expect(isBodyGuideInvalidated(manifest, bodyFitting, west, 'pose', east)).toBe(true);
		expect(isBodyGuideInvalidated(manifest, bodyFitting, 'walk/east/1', 'pose')).toBe(false);
		expect(skeletons?.[west]).toEqual(preserved ? skeleton : undefined);
		expect(manifest.rig.animations[1].sources).toEqual(record.manifest.rig.animations[1].sources);
	}
);

test.each(['skeleton', 'requested pose', 'gear cell', 'wardrobe membership'] as const)(
	'rejects a concurrent change to reviewed %s before the transaction writes',
	async (dependency) => {
		const { record, read, write, prepare, blob } = await fixture(`conflict-${dependency}`);
		const prepared = await prepare();
		const altered = structuredClone(record);
		if (dependency === 'skeleton') altered.skeletons!['crouch/west/0'].NECK.x++;
		if (dependency === 'requested pose')
			altered.manifest.rig.animations[1].sources!.east!.keypoints![0][0].x++;
		if (dependency === 'gear cell')
			altered.manifest.items[1].layers[0].cells!.crouch.east![0] = null;
		if (dependency === 'wardrobe membership')
			altered.manifest.items.push({ ...altered.manifest.items[1], id: 'other' });
		const edit = db.editIdleCharacter;
		const race = vi.spyOn(db, 'editIdleCharacter').mockImplementationOnce(async (...args) => {
			await write(altered);
			return edit(...args);
		});
		try {
			expect(await prepared.publish()).toMatchObject({ status: 'conflict' });
		} finally {
			race.mockRestore();
		}
		expect(await read()).toEqual(altered);
		expect(await blob()).toBeUndefined();
	}
);

test('declines active or retained work, then leaves both records intact on checkpoint conflict', async () => {
	const { record, read, write, prepare, blob } = await fixture('work-guard');
	const key = 'body-save-conflicting-draft';
	await db.put('projects', key, { revision: 2 });
	const update = vi.fn(() => {
		throw new Error('checkpoint conflict');
	});
	const prepared = await prepare({ key, update });
	await db.put('jobs', 'body-save-active-job', { state: 'running' });
	try {
		expect(await prepared.publish()).toEqual({ status: 'active-work' });
	} finally {
		await db.del('jobs', 'body-save-active-job');
	}
	const retained = structuredClone(record);
	retained.stateGenerations = {
		saved: {} as NonNullable<StoredProject['stateGenerations']>[string]
	};
	await write(retained);
	expect(await prepared.publish()).toEqual({ status: 'active-work' });
	expect(update).not.toHaveBeenCalled();
	await write(record);
	expect(await prepared.publish()).toMatchObject({
		status: 'conflict',
		cause: new Error('checkpoint conflict')
	});
	expect(update).toHaveBeenCalledExactlyOnceWith({ revision: 2 });
	expect(await read()).toEqual(record);
	expect(await db.get('projects', key)).toEqual({ revision: 2 });
	expect(await blob()).toBeUndefined();
});

test('carries a previous body fitting forward and invalidates only the selected anchor index', async () => {
	const initial = await fixture('second-revision');
	const prepared = await initial.prepare();
	const first = await prepared.publish();
	if (first.status !== 'applied') throw new Error(first.status);
	expect(await prepared.publish()).toEqual({ status: 'already-applied', revisionId: 'body-r1' });

	const source = initial.images.get(initial.source)!;
	const after = structuredClone(source);
	after.data.set([100, 214, 220, 255], (20 * 64 + 30) * 4);
	const second = await publishUnifiedFrameEdit(
		first.change.after,
		new Map([...initial.images, ...first.images]),
		[
			{
				itemId: first.change.after.manifest.rig.baseItem,
				clip: 'walk',
				facing: 'east',
				cell: 1,
				pieces: new Map([['main', after]])
			}
		],
		'body-r2'
	);
	if (second.status !== 'applied') throw new Error(second.status);
	const result = second.change.after;
	expect(result.bodyFitting?.carried[0].pending.map(({ key }) => key)).toEqual([
		'crouch/east/0',
		'crouch/west/0'
	]);
	expect(result.manifest.items[0].frameEdits?.map(({ anim }) => anim)).toEqual(['crouch', 'walk']);
	expect(result.manifest.rig.anchors?.hip?.walk.east?.[0]).toEqual([22, 18]);
	expect(result.manifest.rig.anchors?.hip?.walk.east?.[1]).toBeUndefined();
	expect(result.manifest.items[1]).toEqual(initial.record.manifest.items[1]);
});
