import { beforeEach, expect, test, vi } from 'vitest';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { sha256 } from '../../src/lib/image/hash.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { shopCandidateKey, type ShopBatch } from '../../src/lib/store/shop-batches.ts';
import { backupLooks } from '../../src/lib/store/backup-looks.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { cellHash, type Sha256 } from '../../src/lib/rig/rig.ts';
import { editStandingJoint } from '../../src/lib/rig/standing-correction.ts';
import { readStandingInput } from '../../src/lib/rig/standing-input.ts';
import {
	applyStandingRevision,
	prepareStandingRevision
} from '../../src/lib/rig/standing-revision.ts';
import {
	characterFingerprint,
	downloadArchivedBackup,
	exportBackup,
	listArchiveDownloads,
	planRestore,
	readBackupCopy,
	readRestoreSource,
	RestoreChangedError,
	restoreCharacters
} from '../../src/lib/store/backup.ts';
import type { ItemStow } from '../../src/lib/store/manifest.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { pixeldollLibrary } from '../../src/lib/sync/pixeldoll.ts';
import { unzip, zip } from '../../src/lib/store/zip.ts';
import { equipmentFixture } from './equipment-fixture.ts';

// IndexedDB is a browser API (its batch rollback is a self-test in db.ts): this stand-in keeps the same contract, reading one
// snapshot and refusing to overwrite, so these tests cover what is planned and written.
const saved = vi.hoisted(() => ({
	projects: new Map<string, unknown>(),
	blobs: new Map<string, Blob>(),
	jobs: new Map<string, JobRec>(),
	/** Another tab's write between the preview and the restore's transaction. */
	meanwhile: undefined as (() => void) | undefined,
	/** A failure inside the transaction, such as a full disk. */
	failure: undefined as Error | undefined
}));
vi.mock(import('../../src/lib/store/db.ts'), async (original) => {
	const snapshot = (hashes: readonly string[]) => ({
		records: new Map(
			[...saved.projects]
				.filter(([key]) => key.startsWith('rig-'))
				.map(([key, value]) => [key, structuredClone(value)])
		),
		stored: new Set(hashes.filter((hash) => saved.blobs.has(hash))),
		jobs: new Map(saved.jobs)
	});
	return {
		...(await original()),
		get: async <T>(_store: string, key: string) =>
			structuredClone(saved.projects.get(key)) as T | undefined,
		askPersist: async () => undefined,
		readCharacters: async (hashes: readonly string[]) => snapshot(hashes),
		async addCharacters(
			hashes: readonly string[],
			add: (seen: ReturnType<typeof snapshot>) => {
				records: Map<string, unknown>;
				blobs: Map<string, Blob>;
			},
			opaque: ReadonlyMap<string, unknown> = new Map()
		) {
			saved.meanwhile?.();
			saved.meanwhile = undefined;
			const seen = snapshot(hashes),
				out = add(seen);
			for (const id of out.records.keys())
				if (saved.projects.has(id)) throw new DOMException('Key exists', 'ConstraintError');
			if (saved.failure) throw saved.failure;
			for (const [hash, blob] of out.blobs) if (!saved.blobs.has(hash)) saved.blobs.set(hash, blob);
			for (const [id, record] of out.records) saved.projects.set(id, structuredClone(record));
			for (const [id, record] of opaque)
				if (!saved.projects.has(id)) saved.projects.set(id, structuredClone(record));
			return seen;
		},
		async readWorkspaceSnapshot(
			select: (key: string, value: unknown) => boolean,
			references: (
				records: Map<string, unknown>,
				jobs: ReadonlyMap<string, JobRec>
			) => ReadonlyMap<string, unknown>
		) {
			const projects = new Map(
				[...saved.projects]
					.filter(([key, value]) => !key.startsWith('library-archive:') && select(key, value))
					.map(([key, value]) => [key, structuredClone(value)])
			);
			const blobs = new Map<string, Blob>();
			for (const hash of references(projects, saved.jobs).keys()) {
				const blob = saved.blobs.get(hash);
				if (blob) blobs.set(hash, blob);
			}
			return {
				projects,
				blobs,
				retainedIds: [...saved.projects.keys()].filter((key) => key.startsWith('library-archive:'))
			};
		}
	};
});

vi.stubGlobal('__APP_VERSION__', 'test');
vi.stubGlobal('__APP_COMMIT__', 'abc');

let artwork: Map<string, Blob>;
let character: StoredProject;

beforeEach(async () => {
	const { manifest, images } = await equipmentFixture();
	artwork = new Map();
	for (const image of images.values())
		artwork.set(
			(await cellHash(image)).slice(7),
			new Blob([(await encodePngBytes(image)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
		);
	character = {
		id: 'rig-a',
		savedAt: '2026-11-01T00:00:00.000Z',
		creationSpec: 'internal attempt',
		origin: 'studio',
		manifest
	};
	saved.projects = new Map<string, unknown>([
		['rig-a', character],
		['rig-dev', { id: 'rig-dev', origin: 'dev' }],
		['studio-drafts', { id: 'studio-drafts', gens: [] }],
		['dress-fixture:s2', { format: 'pixeldoll/3' }]
	]);
	saved.blobs = new Map(artwork);
	saved.jobs.clear();
	saved.meanwhile = saved.failure = undefined;
});

const backup = async () => (await exportBackup(['secret-key'])).bytes;
const restored = (id: string) => saved.projects.get(id) as StoredProject;

test('Library backup preserves adjacent anchors and restores an indexed absence', async () => {
	const { rig } = character.manifest;
	const move = rig.animations[0];
	move.cells = 3;
	move.frames = Array.from({ length: move.cells }, (_, cell) => ({ cell, ms: 100 }));
	for (const item of character.manifest.items) {
		const row = item.layers[0].cells![move.id].south!;
		row.push(row[0], row[0]);
	}
	const points: [number, number][] = [
		[20, 34],
		[20, 35],
		[21, 36]
	];
	delete points[1];
	rig.anchors = { hip: { [move.id]: { south: points } } };
	const bytes = await backup();
	const source = await readRestoreSource(bytes);

	expect(source.unreadable).toBe(0);
	expect(await characterFingerprint(source.characters.get(character.id)!)).toEqual(
		await characterFingerprint(character)
	);
	saved.projects.clear();
	saved.blobs.clear();
	await restoreCharacters(await planRestore(source));
	const restoredPoints = restored(character.id).manifest.rig.anchors!.hip![move.id].south!;
	expect(restoredPoints).toStrictEqual(points);
	expect(Object.hasOwn(restoredPoints, 1)).toBe(false);
});

test('Library backups keep live mirror ownership and ignore stale marks in restore comparisons', async () => {
	const { manifest } = character;
	manifest.rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	const layer = manifest.items[1].layers[0];
	layer.cells!.rest.west = [null];
	layer.independentMirrors = { 'rest/west/0': null, 'absent/west/0': null };
	const source = await readRestoreSource(await backup());

	expect(source.unreadable).toBe(0);
	expect(
		source.characters.get(character.id)?.manifest.items[1].layers[0].independentMirrors
	).toEqual({ 'rest/west/0': null });
	expect((await planRestore(source)).entries[0].action).toBe('skip');
});

function addStandingRevision() {
	const hex = [...artwork.keys()].at(-1)!;
	const image = `sha256:${hex}` as Sha256;
	const { rig } = character.manifest;
	const keypoints = LABELS.map((label, index) => ({
		label,
		x: 0.25,
		y: 0.5,
		depth: 100 + index
	}));
	rig.rest = { south: { image, keypoints } };
	const target = { projectId: character.id, direction: 'south' } as const;
	const input = { rig, target, image };
	const draft = prepareStandingRevision(input)!;
	const correction = editStandingJoint(rig, draft.correction, 'NOSE', { x: 0.75 })!;
	const result = applyStandingRevision(input, { ...draft, correction }, 'standing-edit');
	if (result.status !== 'applied') throw new Error(`Fixture revision failed: ${result.status}`);
	character.standingRevisions = { south: result.revision };
	character.character = { id: 'provider-character', looks: 'Provider appearance' };
	character.skeletons = { 'rest/south/0': { NOSE: { x: 48, y: 32, z: 0 } } };
	return result.revision;
}

test('backup and workspace copy preserve the standing reference, and restore only rebinds a conflict copy', async () => {
	const head = addStandingRevision();
	character.directionVersions = [
		{
			manifest: structuredClone(character.manifest),
			standingRevisions: structuredClone(character.standingRevisions),
			savedAt: character.savedAt
		}
	];
	const bytes = await backup();
	const source = await readRestoreSource(bytes);
	const copy = await readBackupCopy(bytes);
	expect(source.unreadable).toBe(0);
	expect(copy.projects.get(character.id)).toEqual(source.characters.get(character.id));
	const hex = head.image.slice(7);
	const standing = await artwork.get(hex)!.arrayBuffer();
	expect(await copy.blobs.get(hex)!.arrayBuffer()).toEqual(standing);

	saved.projects.clear();
	saved.blobs.clear();
	await restoreCharacters(await planRestore(source));
	const restoredRecord = restored(character.id);
	expect(restoredRecord).toMatchObject({
		id: character.id,
		standingRevisions: character.standingRevisions,
		manifest: character.manifest,
		character: character.character,
		skeletons: character.skeletons
	});
	expect(await saved.blobs.get(hex)!.arrayBuffer()).toEqual(standing);
	restoredRecord.manifest.name = 'Changed here';
	const original = structuredClone(restoredRecord);
	const plan = await planRestore(source);
	expect(plan.entries).toMatchObject([{ action: 'copy' }]);
	const [{ id }] = (await restoreCharacters(plan)).added;
	expect(id).not.toBe(character.id);
	expect(restored(character.id)).toEqual(original);
	expect(restored(id)).toMatchObject({
		id,
		standingRevisions: { south: { ...head, target: { ...head.target, projectId: id } } },
		manifest: { ...character.manifest, exportId: 'fixture' },
		character: character.character,
		skeletons: character.skeletons
	});
	expect(restored(id).directionVersions?.[0].standingRevisions?.south?.target.projectId).toBe(id);
	expect(readStandingInput(restored(id), 'south')).toEqual(readStandingInput(character, 'south'));
	const archived = source.characters.get(character.id)!;
	expect(await characterFingerprint(restored(id))).toBe(
		await characterFingerprint({
			...archived,
			manifest: { ...archived.manifest, exportId: 'fixture' }
		})
	);
	expect((await planRestore(source)).entries).toMatchObject([{ action: 'skip', match: id }]);
});

test('backup restore and workspace copy omit records carrying invalid standing heads', async () => {
	const head = addStandingRevision();
	const unaffected = structuredClone(character);
	unaffected.id = 'rig-other';
	delete unaffected.standingRevisions;
	delete unaffected.manifest.rig.rest;
	saved.projects.set(unaffected.id, unaffected);
	const files = await unzip(await backup());
	const index = JSON.parse(new TextDecoder().decode(files.get('backup.json')));
	const record = index.characters[0][1] as StoredProject;
	for (const invalid of [
		{ ...head, target: { ...head.target, projectId: unaffected.id } },
		{ ...head, measurement: 'different provider measurement' },
		{ ...head, image: `sha256:${[...artwork.keys()][0]}` as Sha256 }
	]) {
		record.standingRevisions = { south: invalid };
		files.set('backup.json', new TextEncoder().encode(JSON.stringify(index)));
		const archive = await zip([...files].map(([name, data]) => ({ name, data })));
		const source = await readRestoreSource(archive);
		const copy = await readBackupCopy(archive);
		expect(source).toMatchObject({ unreadable: 1, missing: [] });
		expect(copy).toMatchObject({ omitted: 1, missing: [] });
		expect([...source.characters.keys()]).toEqual([unaffected.id]);
		expect([...copy.projects.keys()]).toEqual([unaffected.id]);
		expect(source.blobs.has(head.image.slice(7))).toBe(false);
	}

	const stale = { ...head, target: { ...head.target, projectId: unaffected.id } };
	character.standingRevisions = { south: stale };
	const packed = await exportBackup([]);
	expect(packed).toMatchObject({ characters: 1, hasOmissions: true });
	expect(restored(character.id).standingRevisions).toEqual({ south: stale });
});

test('missing standing artwork uses backup restore’s existing artwork recovery', async () => {
	const head = addStandingRevision();
	const hex = head.image.slice(7);
	saved.blobs.delete(hex);
	const file = await exportBackup([]);
	expect(file).toMatchObject({ hasOmissions: true, characters: 1 });
	const source = await readRestoreSource(file.bytes);
	const copy = await readBackupCopy(file.bytes);
	expect(source).toMatchObject({ unreadable: 0, missing: [hex] });
	expect(copy.missing).toEqual([hex]);
	expect(copy.blobs.has(hex)).toBe(false);
	saved.projects.clear();
	const blocked = await planRestore(source);
	expect(blocked.blockers).toEqual([{ code: 'missingArtwork', id: character.id, count: 1 }]);
	saved.blobs.set(hex, artwork.get(hex)!);
	const recoverable = await planRestore(source);
	expect(recoverable.entries).toMatchObject([{ action: 'add' }]);
	await restoreCharacters(recoverable);
	expect(restored(character.id).standingRevisions).toEqual({ south: head });
});

test('backups keep Try on looks from a Pro Flash sheet and from one multi-frame Pro edit', async () => {
	const art = async (w: number, h: number) => {
		const png = await encodePngBytes(makeImg(w, h));
		const hash = await sha256(png);
		saved.blobs.set(hash, new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
		return hash;
	};
	const requestHash = await sha256('looks request');
	const looks = async (
		id: string,
		endpoint: ShopBatch['plan']['endpoint'],
		layout: ShopBatch['plan']['layout'],
		results: string[]
	): Promise<ShopBatch> => {
		saved.jobs.set(id, {
			id,
			label: 'Looks',
			state: 'done',
			method: 'POST',
			endpoint,
			params: {},
			inputs: [],
			requestHash,
			attempts: 1,
			nextAt: 0,
			createdAt: 1,
			jobs: [
				{
					id: 'provider-id',
					done: true,
					status: 'completed',
					results: results.map((sha, index) => ({ label: `image/${index}`, sha }))
				}
			],
			gens: 6,
			usd: 0
		});
		return {
			id,
			input: { name: 'Hats', slot: 'head', prompt: 'hat', count: 4 },
			plan: {
				rigId: character.id,
				version: 'f'.repeat(64),
				requestHash,
				endpoint,
				layout,
				spec: {
					name: 'Hats',
					slot: 'head',
					prompt: 'hat',
					method: 'anchor',
					key: 'magenta',
					dirs: ['south'],
					anims: ['rest'],
					standing: 'rest'
				},
				seed: 7,
				count: 4,
				cell: 'rest/south/0',
				pad: 0,
				aliases: [],
				batches: [],
				gens: 6,
				finishGens: 0,
				minimumTier: 1
			},
			receiptId: id,
			finishes: {},
			accepted: []
		};
	};
	const frame = () => art(64, 64);
	character.itemVariations = {
		flash: await looks('flash', '/edit-image-pro-flash', { cols: 2, w: 128, h: 128 }, [
			await art(128, 128)
		]),
		pro: await looks('pro', '/edit-animation-v2', null, [
			await frame(),
			await frame(),
			await frame(),
			await frame()
		]),
		short: await looks('short', '/edit-animation-v2', null, [await frame(), await frame()]),
		older: await looks('older', '/edit-animation-v2', null, [
			await frame(),
			await frame(),
			await frame(),
			await frame()
		])
	};
	// From before the reference went last: its frames are the reference and three looks, not four looks.
	character.itemVariations.older.plan.referenceCell = true;
	// Pro Flash never sends a reference cell, and its sheets stop at 192 px.
	const reference = await looks('reference', '/edit-image-pro-flash', { cols: 2, w: 128, h: 192 }, [
		await art(128, 192)
	]);
	reference.plan.referenceCell = true;
	character.itemVariations.reference = reference;
	character.itemVariations.large = await looks(
		'large',
		'/edit-image-pro-flash',
		{ cols: 4, w: 256, h: 64 },
		[await art(256, 64)]
	);
	const source = await readRestoreSource((await exportBackup([])).bytes);
	expect(Object.keys(source.characters.get(character.id)!.itemVariations!).sort()).toEqual([
		'flash',
		'pro'
	]);
});

test('completed Try on artwork survives both backup readers and a renamed restore collision', async () => {
	const frames = await Promise.all(
		[1, 2].map(async (red) => {
			const image = makeImg(64, 64);
			image.data.set([red, 12, 36, 255]);
			const png = await encodePngBytes(image);
			const hash = await sha256(png);
			saved.blobs.set(hash, new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
			return hash;
		})
	);
	const requestHash = await sha256('look request');
	const receipt = (id: string, state: JobRec['state']): JobRec => ({
		id,
		label: 'Look',
		state,
		method: 'POST',
		endpoint: '/edit-animation-v2',
		params: { description: 'private-request-body' },
		inputs: [],
		requestHash,
		attempts: 1,
		nextAt: 0,
		createdAt: 1,
		jobs: [
			{
				id: 'provider-id',
				done: true,
				status: 'completed',
				results: frames.map((sha, index) => ({ label: `image/${index}`, sha }))
			}
		],
		gens: 1,
		usd: 0
	});
	saved.jobs.set('completed-receipt', receipt('completed-receipt', 'done'));
	saved.jobs.set('fitted-west', receipt('fitted-west', 'done'));
	saved.jobs.set('pending-receipt', receipt('pending-receipt', 'queued'));
	const complete: ShopBatch = {
		id: 'complete',
		input: { name: 'New hat', slot: 'head', prompt: 'hat', count: 1 },
		plan: {
			rigId: character.id,
			version: 'f'.repeat(64),
			requestHash,
			endpoint: '/edit-animation-v2',
			layout: null,
			spec: {
				name: 'New hat',
				slot: 'head',
				prompt: 'hat',
				method: 'anchor',
				key: 'magenta',
				dirs: ['south'],
				anims: ['rest'],
				standing: 'rest'
			},
			seed: 7,
			count: 1,
			cell: 'rest/south/0',
			pad: 0,
			aliases: [],
			batches: [],
			gens: 1,
			finishGens: 0,
			minimumTier: 1
		},
		receiptId: 'completed-receipt',
		finishes: {},
		accepted: []
	};
	const candidate = shopCandidateKey(complete.id, 0);
	const oldBody = makeImg(64, 64);
	oldBody.data.set([17, 24, 61, 255]);
	const oldHash = await cellHash(oldBody);
	const oldManifest = structuredClone(character.manifest);
	oldManifest.items.find(({ id }) => id === oldManifest.rig.baseItem)!.layers[0].cells!.rest.south =
		[oldHash];
	saved.blobs.set(
		oldHash.slice(7),
		new Blob([(await encodePngBytes(oldBody)) as Uint8Array<ArrayBuffer>])
	);
	complete.directionSource = { manifest: oldManifest };
	character.directionVersions = [{ manifest: oldManifest, savedAt: character.savedAt }];
	character.shopTrashFolders = { archived: 'recently-deleted:shop-folder' };
	character.itemVariations = {
		complete: {
			...complete,
			finishes: {
				[candidate]: {
					draft: {
						rigId: character.id,
						spec: { ...complete.plan.spec, id: candidate, dirs: ['south', 'west', 'east'] },
						calls: [
							{
								kind: 'edit',
								cells: [complete.plan.cell],
								seed: 7,
								recId: 'completed-receipt',
								rerolls: 0,
								old: ['pending-receipt']
							},
							{
								kind: 'edit',
								cells: ['rest/west/0'],
								seed: 8,
								recId: 'fitted-west',
								rerolls: 0,
								old: []
							},
							{
								kind: 'edit',
								cells: ['rest/east/0'],
								seed: 9,
								recId: 'pending-receipt',
								rerolls: 0,
								old: []
							}
						],
						log: [],
						variation: { plan: complete.plan, index: 0, standingAliases: [] }
					}
				}
			}
		},
		pending: { ...complete, id: 'pending', receiptId: 'pending-receipt' }
	};
	const file = await exportBackup(['private-request-body']);
	expect(file.hasOmissions).toBe(false);
	const source = await readRestoreSource(file.bytes);
	const copy = await readBackupCopy(file.bytes);
	const { bodies } = await pixeldollLibrary.read();
	const synced = bodies.get(character.id);
	expect(pixeldollLibrary.check(synced)).toBe('ok');
	expect(pixeldollLibrary.refs(synced)).toContain(oldHash.slice(7));
	expect(synced).not.toHaveProperty('itemVariations');
	expect(synced).not.toHaveProperty('shopTrashFolders');
	expect(source.characters.get(character.id)).not.toHaveProperty('shopTrashFolders');
	const looks = source.characters.get(character.id)!.itemVariations!;
	expect(Object.keys(looks)).toEqual(['complete']);
	expect(copy.projects.get(character.id)).toEqual(source.characters.get(character.id));
	expect(source.characters.get(character.id)?.directionVersions).toEqual(
		character.directionVersions
	);
	expect(looks.complete.directionSource).toEqual(complete.directionSource);
	const archivedFinish = looks.complete.finishes[candidate].draft;
	expect(archivedFinish.calls[1].savedResult?.id).toBe('fitted-west');
	expect(archivedFinish.calls[2]).toMatchObject({ cells: ['rest/east/0'] });
	expect(archivedFinish.calls[2].recId).toBeUndefined();
	expect(copy.blobs.has(oldHash.slice(7))).toBe(true);
	for (const hash of frames) {
		expect(source.blobs.has(hash)).toBe(true);
		expect(copy.blobs.has(hash)).toBe(true);
	}
	expect(JSON.stringify(looks)).not.toMatch(/private-request-body|provider-id|pending-receipt/);
	// The east finish was still queued: it may yet be charged on this device, so finishing the copy warns before paying.
	expect(looks.complete.sentFinishes).toEqual([candidate]);
	for (const [state, attempts, warned] of [
		['running', 1, true],
		['lost', 1, true],
		['failed', 1, true],
		['failed', 0, false]
	] as const) {
		const jobs = new Map(saved.jobs);
		jobs.set('pending-receipt', { ...receipt('pending-receipt', state), attempts });
		expect(
			backupLooks(character, jobs).batches?.complete.sentFinishes,
			`${state} ${attempts}`
		).toEqual(warned ? [candidate] : undefined);
	}
	expect((await planRestore(source)).entries).toMatchObject([{ action: 'skip', match: 'rig-a' }]);

	delete character.itemVariations;
	saved.jobs.clear();
	for (const hash of frames) saved.blobs.delete(hash);
	const plan = await planRestore(source);
	expect(plan.entries).toMatchObject([{ action: 'copy' }]);
	const [{ id }] = (
		await restoreCharacters(plan, {
			keepArchived: false,
			keys: [],
			copyName: (name) => name + ' copy'
		})
	).added;
	const restoredBatch = restored(id).itemVariations!.complete;
	expect(restoredBatch.plan.rigId).toBe(id);
	// Looks kept from the restored copy name the same local receipt as looks kept before the backup.
	expect(restoredBatch).toMatchObject({
		receiptId: 'completed-receipt',
		savedSource: { id: 'completed-receipt' },
		sentFinishes: [candidate]
	});
	expect(restoredBatch.finishes[candidate].draft).toMatchObject({
		rigId: id,
		variation: { plan: { rigId: id } }
	});
	expect(saved.jobs.size).toBe(0);
	expect((await planRestore(source)).entries).toMatchObject([{ action: 'skip', match: id }]);

	const files = await unzip(file.bytes);
	files.set(`blobs/${frames[0]}`, files.get(`blobs/${frames[1]}`)!);
	const damaged = await readRestoreSource(
		await zip([...files].map(([name, data]) => ({ name, data })))
	);
	expect(damaged.missing).toContain(frames[0]);
	expect(damaged.blobs.has(frames[0])).toBe(false);
});

test('a backup holds only saved Studio characters and restores them with their artwork', async () => {
	const reference = [...artwork.keys()].at(-1)!;
	character.manifest.rig.animations[0].sources = {
		south: {
			route: 'import',
			reference: `sha256:${reference}` as Sha256,
			referenceKeypoints: [],
			provenance: []
		}
	};
	const stateGenerations = { 'pending-state': { token: 'pending-state' } };
	const appearanceEdits = { '': { id: 'pending-appearance' } };
	const deviceLocal = {
		creationSpec: 'internal attempt',
		setupReceipt: 'setup-from-this-device',
		moveRecovery: { id: 'local-move-attempt' },
		moveReviews: { walk: { id: 'local-move-review' } },
		stateGenerations,
		appearanceEdits
	};
	const managedStates = { rest: 'remote-state-id' };
	saved.projects.set('rig-a', {
		...character,
		...deviceLocal,
		managedStates
	});
	const { bodies } = await pixeldollLibrary.read();
	expect(bodies.get('rig-a')).toMatchObject({ id: 'rig-a', origin: 'studio', managedStates });
	for (const localField of Object.keys(deviceLocal))
		expect(bodies.get('rig-a')).not.toHaveProperty(localField);
	const file = await exportBackup([]);
	expect(file).toMatchObject({ characters: 1, hasOmissions: false });
	const source = await readRestoreSource(file.bytes);
	expect(source).toMatchObject({ build: 'test (abc)', unreadable: 0 });
	expect([...source.characters.keys()]).toEqual(['rig-a']);
	for (const localField of Object.keys(deviceLocal))
		expect(source.characters.get('rig-a')).not.toHaveProperty(localField);
	expect(source.blobs.has(reference)).toBe(true);
	expect(restored('rig-a')).toMatchObject({ stateGenerations, appearanceEdits });
	expect((await planRestore(source)).entries).toMatchObject([{ action: 'skip', match: 'rig-a' }]);

	saved.projects = new Map([['rig-dev', { id: 'rig-dev', origin: 'dev' }]]);
	saved.blobs = new Map();
	const plan = await planRestore(source);
	expect(plan.entries).toMatchObject([{ id: 'rig-a', name: 'Fixture', action: 'add' }]);
	expect(plan.warnings).toEqual([]);
	expect(plan.blockers).toEqual([]);
	expect(await restoreCharacters(plan)).toEqual({ added: [{ from: 'rig-a', id: 'rig-a' }] });
	expect(restored('rig-a')).toMatchObject({
		origin: 'studio',
		manifest: character.manifest,
		restoredFrom: { id: 'rig-a', fingerprint: plan.entries[0].fingerprint, build: 'test (abc)' }
	});
	expect([...saved.blobs.keys()].sort()).toEqual(
		[...(await readRestoreSource(file.bytes)).blobs.keys()].sort()
	);

	// The same backup again finds the restored character unchanged.
	const again = await planRestore(source);
	expect(again.entries).toMatchObject([{ action: 'skip', match: 'rig-a' }]);
	expect(await restoreCharacters(again)).toEqual({ added: [] });
});

test("a backup carries a stowed look's artwork and a restore brings it back", async () => {
	const look = makeImg(64, 64);
	look.data.set([90, 60, 30, 255], (30 * 64 + 34) * 4);
	const hash = await cellHash(look);
	saved.blobs.set(
		hash.slice(7),
		new Blob([(await encodePngBytes(look)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
	);
	const stow: ItemStow = {
		target: 'back',
		layer: { id: 'stow', role: 'stow_back', z: 130, cells: { rest: { south: [hash] } } },
		provenance: []
	};
	character.manifest.items.find((item) => item.id === 'hat')!.stow = stow;
	saved.projects.set('rig-a', character);
	const source = await readRestoreSource(await backup());
	expect(source.blobs.has(hash.slice(7))).toBe(true);

	saved.projects = new Map();
	saved.blobs = new Map();
	const plan = await planRestore(source);
	expect(await restoreCharacters(plan)).toEqual({ added: [{ from: 'rig-a', id: 'rig-a' }] });
	expect(restored('rig-a').manifest.items.find((item) => item.id === 'hat')!.stow).toEqual(stow);
	expect(saved.blobs.has(hash.slice(7))).toBe(true);
});

test('a restore copies a character whose ID holds different content, and explains an edited copy', async () => {
	const source = await readRestoreSource(await backup());
	const edited = structuredClone(character);
	edited.manifest.name = 'Renamed here';
	saved.projects.set('rig-a', edited);
	const before = structuredClone(saved.projects.get('rig-a'));

	const plan = await planRestore(source);
	expect(plan.entries).toMatchObject([{ id: 'rig-a', action: 'copy' }]);
	const [{ id: copy }] = (
		await restoreCharacters(plan, {
			keepArchived: false,
			keys: [],
			copyName: (name) => `${name} (Restored)`
		})
	).added;
	expect(copy).toMatch(/^rig-[0-9a-f-]{36}$/);
	expect(saved.projects.get('rig-a')).toEqual(before);
	expect(restored(copy)).toMatchObject({
		id: copy,
		manifest: { name: 'Fixture (Restored)', exportId: 'fixture_restored' },
		restoredFrom: { id: 'rig-a', fingerprint: plan.entries[0].fingerprint }
	});

	// What it wears or when it was saved is not an edit; its content is.
	const worn = { ...restored(copy), savedAt: 'later', dress: { current: {} } };
	saved.projects.set(copy, worn);
	expect((await planRestore(source)).entries).toMatchObject([{ action: 'skip', match: copy }]);
	worn.manifest.presets = [];
	saved.projects.set(copy, worn);
	const next = await planRestore(source);
	expect(next.entries).toMatchObject([{ action: 'copy' }]);
	expect(next.warnings).toEqual([{ code: 'editedRestore', id: 'rig-a', copies: [copy] }]);

	// The edited copy keeps its lineage when the original is gone: the file's version is another copy, not the original.
	saved.projects.delete('rig-a');
	const orphan = await planRestore(source);
	expect(orphan.entries).toMatchObject([{ action: 'copy' }]);
	expect(orphan.warnings).toEqual([{ code: 'editedRestore', id: 'rig-a', copies: [copy] }]);
	const [{ id: third }] = (await restoreCharacters(orphan)).added;
	expect([...saved.projects.keys()].filter((id) => id.startsWith('rig-'))).toEqual([
		'rig-dev',
		copy,
		third
	]);
	expect(restored(third).restoredFrom?.id).toBe('rig-a');
	expect((await planRestore(source)).entries).toMatchObject([{ action: 'skip', match: third }]);
});

test('a restored rider keeps the mount it came with: itself, a copy restored with it, or one already here', async () => {
	const rides = (id: string, mount: string) => {
		const record = { ...structuredClone(character), id };
		record.manifest.rig.mount = { character: mount };
		record.manifest.exportId = id.replace('-', '_');
		return record;
	};
	const ridden = (id: string) => restored(id).manifest.rig.mount?.character;
	saved.projects.set('rig-a', rides('rig-a', 'rig-a'));
	saved.projects.set('rig-b', rides('rig-b', 'rig-a'));
	saved.projects.set('rig-c', rides('rig-c', 'rig-elsewhere'));
	const source = await readRestoreSource(await backup());
	const skipped = { action: 'skip' };
	expect((await planRestore(source)).entries).toMatchObject([skipped, skipped, skipped]);

	// The mount's ID holds another character here, so it comes back as a copy; its rider is gone and returns as itself.
	const other = rides('rig-a', 'rig-a');
	other.manifest.name = 'Another character';
	saved.projects.set('rig-a', other);
	saved.projects.delete('rig-b');
	const { added } = await restoreCharacters(await planRestore(source));
	expect(added.map(({ from }) => from)).toEqual(['rig-a', 'rig-b']);
	const copy = added[0].id;
	expect(copy).not.toBe('rig-a');
	expect(ridden(copy)).toBe(copy);
	expect(ridden('rig-b')).toBe(copy);
	expect(ridden('rig-a')).toBe('rig-a');
	expect((await planRestore(source)).entries).toMatchObject([
		{ action: 'skip', match: copy },
		{ action: 'skip', match: 'rig-b' },
		skipped
	]);

	// Choosing another mount since is an edit, so the file's rider comes back beside it, on the copy already here.
	restored('rig-b').manifest.rig.mount = { character: 'rig-c' };
	const [again] = (await restoreCharacters(await planRestore(source))).added;
	expect(again).toMatchObject({ from: 'rig-b' });
	expect(again.id).not.toBe('rig-b');
	expect(ridden(again.id)).toBe(copy);
});

test.each([
	['a rider and its mount', { 'rig-a': undefined, 'rig-b': 'rig-a' }],
	['a rider on a ridden mount', { 'rig-a': undefined, 'rig-b': 'rig-a', 'rig-c': 'rig-b' }],
	['two that ride each other', { 'rig-a': 'rig-b', 'rig-b': 'rig-a' }]
] as [string, Record<string, string | undefined>][])(
	'%s come back together once the saved mount was edited, beside riders left as they are, and only once',
	async (_name, links) => {
		const ids = Object.keys(links);
		for (const id of ids) {
			const record = { ...structuredClone(character), id };
			record.manifest.name = id;
			record.manifest.exportId = id.replace('-', '_');
			if (links[id]) record.manifest.rig.mount = { character: links[id] };
			saved.projects.set(id, record);
		}
		const source = await readRestoreSource(await backup());
		restored('rig-a').manifest.name = 'Edited mount';
		const before = structuredClone(ids.map(restored));

		const plan = await planRestore(source);
		expect(plan.entries.map(({ action }) => action)).toEqual(ids.map(() => 'copy'));
		expect(plan.warnings).toEqual([]);
		const { added } = await restoreCharacters(plan);
		const copies = new Map(added.map(({ from, id }) => [from, id]));
		for (const id of ids)
			expect(restored(copies.get(id)!).manifest.rig.mount?.character).toBe(
				links[id] && copies.get(links[id])
			);
		expect(ids.map(restored)).toEqual(before);

		expect((await planRestore(source)).entries).toMatchObject(
			ids.map((id) => ({ action: 'skip', match: copies.get(id) }))
		);
	}
);

test('a restored rider never rides another character saved under the ID of a mount that could not be restored', async () => {
	const rider = { ...structuredClone(character), id: 'rig-b' };
	rider.manifest.rig.mount = { character: 'rig-a' };
	saved.projects.set('rig-b', rider);
	const mark = makeImg(32, 32);
	mark.data.set([9, 9, 9, 255]);
	const hash = await cellHash(mark);
	const base = character.manifest.items.find(({ id }) => id === character.manifest.rig.baseItem)!;
	const cells = Object.values(base.layers[0].cells!)[0];
	const facing = Object.keys(cells)[0] as keyof typeof cells;
	cells[facing] = [hash];
	saved.blobs.set(
		hash.slice(7),
		new Blob([(await encodePngBytes(mark)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
	);
	const source = await readRestoreSource(await backup());
	source.blobs.delete(hash.slice(7));
	saved.blobs.delete(hash.slice(7));
	saved.projects.delete('rig-b');

	// Nobody holds the ID: the link waits for a file that can restore the mount.
	saved.projects.delete('rig-a');
	const waiting = await planRestore(source);
	expect(waiting.entries).toMatchObject([{ action: 'blocked' }, { action: 'add' }]);
	await restoreCharacters(waiting);
	expect(restored('rig-b').manifest.rig.mount).toEqual({ character: 'rig-a' });
	saved.projects.delete('rig-b');

	const other = { ...structuredClone(character), id: 'rig-a' };
	other.manifest.name = 'Another character';
	saved.projects.set('rig-a', other);
	await restoreCharacters(await planRestore(source));
	expect(restored('rig-b').manifest.rig.mount).toBeUndefined();
	expect((await planRestore(source)).entries).toMatchObject([
		{ action: 'blocked' },
		{ action: 'skip', match: 'rig-b' }
	]);
});

test('archive downloads can be retained and re-exported byte for byte', async () => {
	saved.projects.set('rig-old', {
		...character,
		id: 'rig-old',
		manifest: { ...character.manifest, format: 'pixeldoll/2' }
	});
	const download = await downloadArchivedBackup([]);
	expect(download).toBeDefined();
	const source = await readRestoreSource(download!);
	expect(source.characters.size).toBe(0);
	expect(source.archives).toHaveLength(1);
	const { data } = source.archives![0];
	expect(data.buffer.byteLength).toBe(data.byteLength);
	saved.projects.delete('rig-old');
	const plan = await planRestore(source);
	const options = { keepArchived: true, keys: [], copyName: (name: string) => name };
	await restoreCharacters(plan, { ...options, keepArchived: false });
	expect((await listArchiveDownloads()).retainedIds).toEqual([]);
	await restoreCharacters(plan, options);
	await restoreCharacters(plan, options);
	expect(saved.projects.has('rig-old')).toBe(false);
	const id = source.archives![0].id;
	expect(await downloadArchivedBackup([], id)).toEqual(download);
	const reexport = await readRestoreSource((await exportBackup([])).bytes);
	expect(reexport.archives).toEqual(source.archives);
});

test('an archive cannot carry a known key disguised as JSON escapes', async () => {
	const key = 'fake-known-key';
	saved.projects.set('rig-old', {
		...character,
		id: 'rig-old',
		manifest: { ...character.manifest, format: 'pixeldoll/2', name: key }
	});
	const files = await unzip((await downloadArchivedBackup([]))!);
	const index = 'incompatible.json';
	const text = new TextDecoder().decode(files.get(index));
	files.set(index, new TextEncoder().encode(text.replace(key, '\\u0066ake-known-key')));
	const escaped = await zip([...files].map(([name, data]) => ({ name, data })));
	await expect(readRestoreSource(escaped, [key])).rejects.toMatchObject({
		translation: { key: 'backup.error.containsKey' }
	});
});

test('an invalid retained archive does not block downloading another archive', async () => {
	saved.projects.set('rig-old', {
		...character,
		id: 'rig-old',
		manifest: { ...character.manifest, format: 'pixeldoll/2' }
	});
	const download = (await downloadArchivedBackup([]))!;
	const [archive] = (await readRestoreSource(download)).archives!;
	const damaged = `library-archive:${'0'.repeat(64)}`;
	saved.projects.set(damaged, { ...archive, id: damaged });
	saved.projects.set(archive.id, archive);
	expect(await listArchiveDownloads()).toEqual({
		localCount: 1,
		retainedIds: [damaged, archive.id]
	});
	await expect(downloadArchivedBackup([], damaged)).rejects.toMatchObject({
		translation: { key: 'incompatible.error.invalid' }
	});
	await expect(downloadArchivedBackup([], archive.id)).resolves.toEqual(download);
});

test('identical characters under different IDs are separate characters', async () => {
	saved.projects.set('rig-clone', { ...structuredClone(character), id: 'rig-clone' });
	const source = await readRestoreSource(await backup());
	expect((await planRestore(source)).entries).toMatchObject([
		{ id: 'rig-a', action: 'skip', match: 'rig-a' },
		{ id: 'rig-clone', action: 'skip', match: 'rig-clone' }
	]);

	saved.projects.delete('rig-clone');
	const plan = await planRestore(source);
	expect(plan.entries).toMatchObject([
		{ id: 'rig-a', action: 'skip' },
		{ id: 'rig-clone', action: 'add' }
	]);
	expect(plan.entries[0].fingerprint).toBe(plan.entries[1].fingerprint);
	expect((await restoreCharacters(plan)).added).toEqual([{ from: 'rig-clone', id: 'rig-clone' }]);

	saved.projects = new Map();
	saved.blobs = new Map();
	expect((await restoreCharacters(await planRestore(source))).added).toEqual([
		{ from: 'rig-a', id: 'rig-a' },
		{ from: 'rig-clone', id: 'rig-clone' }
	]);
});

test('a character missing artwork it shows is skipped while the rest restore', async () => {
	const second = structuredClone(character);
	second.id = 'rig-b';
	second.manifest.items = second.manifest.items.filter(({ slot }) => slot === 'body');
	second.manifest.presets = [{ id: 'default', name: 'Default', items: {}, variants: {} }];
	second.manifest.materials = second.manifest.materials.filter(({ owner }) => owner === 'base');
	saved.projects.set('rig-b', second);
	const hat = character.manifest.items.find(({ id }) => id === 'hat')!.layers[0].cells!.rest!
		.south![0]!;
	saved.blobs.delete(hat.slice(7));
	const file = await exportBackup([]);
	expect(file).toMatchObject({ characters: 2, hasOmissions: true });

	saved.projects = new Map();
	saved.blobs = new Map();
	const plan = await planRestore(await readRestoreSource(file.bytes));
	expect(plan.entries).toMatchObject([
		{ id: 'rig-a', action: 'blocked' },
		{ id: 'rig-b', action: 'add' }
	]);
	expect(plan.blockers).toEqual([{ code: 'missingArtwork', id: 'rig-a', count: 1 }]);
	expect(await restoreCharacters(plan)).toEqual({ added: [{ from: 'rig-b', id: 'rig-b' }] });
	expect([...saved.projects.keys()]).toEqual(['rig-b']);
});

test('undo history whose artwork is missing is left out of backups and restores, never blocking them', async () => {
	// Modeled on a library restored from a workspace ZIP that did not carry Fix frames history: the character's frameEdits
	// referenced before/after artwork that was never stored here, and its backup then listed it missing and was refused.
	const [kept, keptAfter] = [...artwork.keys()];
	const [gone, goneAfter] = ['e'.repeat(64), 'f'.repeat(64)];
	const anim = character.manifest.rig.animations[0].id;
	const frame = (cell: number, before: string, after: string) => ({
		dir: 'south' as const,
		cell,
		layers: [
			{
				id: 'main' as const,
				before: `sha256:${before}` as Sha256,
				after: `sha256:${after}` as Sha256
			}
		],
		cut: { before: null, after: null }
	});
	const history = [
		{
			version: 'frames-v1' as const,
			id: 'edit-1',
			anim,
			frames: [frame(2, gone, goneAfter), frame(3, kept, keptAfter)]
		},
		{ version: 'frames-v1' as const, id: 'edit-2', anim, frames: [frame(5, gone, goneAfter)] }
	];
	const base = (record: StoredProject) =>
		record.manifest.items.find(({ slot }) => slot === 'body')!;
	base(character).frameEdits = history;

	const file = await exportBackup([]);
	expect(file.hasOmissions).toBe(false);
	const files = await unzip(file.bytes);
	const index = JSON.parse(new TextDecoder().decode(files.get('backup.json')));
	expect(index.missing).toEqual([]);
	const packed = new Map<string, StoredProject>(index.characters);
	expect(base(packed.get('rig-a')!).frameEdits).toEqual([
		{ ...history[0], frames: [history[0].frames[1]] }
	]);
	expect(files.has(`blobs/${keptAfter}`)).toBe(true);

	// A backup written before this fix: the whole history, with its absent artwork listed missing.
	index.characters = [['rig-a', { ...character, manifest: structuredClone(character.manifest) }]];
	index.missing = [gone, goneAfter];
	files.set('backup.json', new TextEncoder().encode(JSON.stringify(index)));
	const older = await zip([...files].map(([name, data]) => ({ name, data })));
	saved.projects = new Map();
	saved.blobs = new Map();
	const source = await readRestoreSource(older);
	expect(source).toMatchObject({ trimmed: 1, missing: [] });
	const plan = await planRestore(source);
	expect(plan.blockers).toEqual([]);
	expect(plan.warnings).toEqual([{ code: 'trimmedHistory', count: 1 }]);
	expect(await restoreCharacters(plan)).toEqual({ added: [{ from: 'rig-a', id: 'rig-a' }] });
	expect(base(restored('rig-a')).frameEdits).toEqual([
		{ ...history[0], frames: [history[0].frames[1]] }
	]);
	expect(saved.blobs.has(keptAfter)).toBe(true);
	expect([...saved.blobs.keys()]).not.toContain(gone);

	// Restoring the full backup over the trimmed character finds it unchanged: history is not part of its content.
	saved.projects.set('rig-a', { ...restored('rig-a'), restoredFrom: undefined });
	expect((await planRestore(source)).entries).toMatchObject([{ action: 'skip', match: 'rig-a' }]);
});

test('a restore writes nothing and refreshes its preview when saved characters change first', async () => {
	const source = await readRestoreSource(await backup());
	saved.projects = new Map();
	saved.blobs = new Map();
	const plan = await planRestore(source);
	expect(plan.entries).toMatchObject([{ action: 'add' }]);
	saved.meanwhile = () =>
		saved.projects.set('rig-a', {
			...character,
			manifest: { ...character.manifest, name: 'Other tab' }
		});
	const changed = await restoreCharacters(plan).catch((error: unknown) => error);
	expect(changed).toBeInstanceOf(RestoreChangedError);
	expect((changed as RestoreChangedError).plan.entries).toMatchObject([{ action: 'copy' }]);
	expect([...saved.projects.keys()]).toEqual(['rig-a']);
	expect(saved.blobs.size).toBe(0);
});

test('a failed restore adds no character and no artwork', async () => {
	const source = await readRestoreSource(await backup());
	saved.projects = new Map();
	saved.blobs = new Map();
	saved.failure = new DOMException('The disk is full', 'QuotaExceededError');
	await expect(restoreCharacters(await planRestore(source))).rejects.toThrow('The disk is full');
	expect(saved.projects.size).toBe(0);
	expect(saved.blobs.size).toBe(0);
});

test('a key in a saved field blocks a backup', async () => {
	saved.projects.set('rig-a', {
		...character,
		manifest: { ...character.manifest, name: 'secret-key' }
	});
	await expect(backup()).rejects.toThrow('PixelLab key');
});

test('a debugging backup carries its debug folder, and restore and Open as a copy ignore it', async () => {
	const debug = [
		{ name: 'debug/log.json', data: new TextEncoder().encode('[]') },
		{ name: `debug/blobs/${'f'.repeat(64)}`, data: new Uint8Array([1, 2, 3]) }
	];
	const file = await exportBackup([], debug);
	expect([...(await unzip(file.bytes)).keys()]).toEqual(
		expect.arrayContaining(['debug/log.json', `debug/blobs/${'f'.repeat(64)}`])
	);
	const source = await readRestoreSource(file.bytes);
	expect([...source.characters.keys()]).toEqual(['rig-a']);
	expect(source.unreadable).toBe(0);
	const copy = await readBackupCopy(file.bytes);
	expect([...copy.projects.keys()]).toEqual(['rig-a']);
});

test('a restored character whose Export ID another saved character holds gets its own', async () => {
	const alias = 'fixture';
	restored('rig-a').manifest.exportId = alias;
	const source = await readRestoreSource(await backup());
	// Another library's character with the same name already holds that Export ID here.
	const other = structuredClone(character);
	other.manifest.exportId = alias;
	saved.projects.delete('rig-a');
	saved.projects.set('rig-other', { ...other, id: 'rig-other' });

	const plan = await planRestore(source);
	expect(plan.entries).toMatchObject([{ id: 'rig-a', action: 'add' }]);
	await restoreCharacters(plan);
	const exportId = restored('rig-a').manifest.exportId;
	expect(exportId).toBeTruthy();
	expect(exportId).not.toBe(alias);
	expect(restored('rig-other').manifest.exportId).toBe(alias);
	// Its new alias is not an edit: restoring the same file again skips it.
	expect((await planRestore(source)).entries).toMatchObject([{ action: 'skip', match: 'rig-a' }]);
});
