import { beforeAll, expect, test, vi } from 'vitest';
import { sha256, sha256Sync } from '../../src/lib/image/hash.ts';
import { itemVariantVersionInput } from '../../src/lib/items/look-version.ts';
import { retainSlotDirections, SLOTS } from '../../src/lib/items/slots.ts';
import * as db from '../../src/lib/store/db.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	workspaceCopy: true
}));

beforeAll(() => db.installWorkspaceCopy(new Map(), new Map()));

test.each(['trim unavailable overrides', 'store empty overrides'])(
	'category cleanup keeps a saved look current when we %s',
	async (change) => {
		const { manifest } = await equipmentFixture();
		manifest.rig.directions = [{ id: 'south' }];
		const slot = SLOTS.find(({ id }) => id === 'main_hand')!;
		manifest.slots = manifest.slots.filter(({ id }) => id !== slot.id);
		if (change === 'store empty overrides') manifest.slots.push({ ...slot, zOverrides: undefined });
		const record = {
			id: `held-look-${change}`,
			manifest,
			origin: 'studio',
			savedAt: ''
		} as StoredProject;
		const plan = {
			spec: { slot: slot.id },
			requestHash: 'paid',
			version: sha256Sync(itemVariantVersionInput(record, slot.id))
		};
		record.itemVariations = {
			looks: { id: 'looks', plan, finishes: {} }
		} as unknown as StoredProject['itemVariations'];
		await db.put('projects', record.id, record);
		const saved = await db.update<StoredProject>('projects', record.id, (rec) => {
			rec!.manifest.slots = rec!.manifest.slots.filter(({ id }) => id !== slot.id);
			rec!.manifest.slots.push(
				...(change === 'trim unavailable overrides'
					? retainSlotDirections([slot], rec!.manifest.rig.directions)
					: [{ ...slot, zOverrides: [] }])
			);
			return rec!;
		});
		const oldVersion = saved.itemVariations!.looks.plan.version;
		expect(oldVersion).toBe(sha256Sync(itemVariantVersionInput(saved, slot.id)));
		expect(saved.itemVariations!.looks.directionSource).toBeUndefined();
		const changed = await db.update<StoredProject>('projects', record.id, (rec) => {
			rec!.manifest.slots.find(({ id }) => id === slot.id)!.z++;
			return rec!;
		});
		expect(changed.itemVariations!.looks.plan.version).toBe(oldVersion);
		expect(changed.itemVariations!.looks.plan.version).not.toBe(
			sha256Sync(itemVariantVersionInput(changed, slot.id))
		);
	}
);

test('the waiting-free hash matches WebCrypto at every padding length', async () => {
	for (let n = 0; n < 130; n++) {
		const text = 'ação 体 '.repeat(30).slice(0, n);
		expect(sha256Sync(text)).toBe(await sha256(text));
	}
});

test('any move change keeps Try on looks usable', async () => {
	const { manifest } = await equipmentFixture();
	const body = manifest.items[0].layers[0];
	const drawn = body.cells!.rest.south![0]!;
	manifest.rig.rest = { south: { image: drawn, keypoints: [] } };
	const record = { id: 'rig-looks', manifest, origin: 'studio', savedAt: '' } as StoredProject;
	const plan = {
		spec: { slot: 'head' },
		cell: 'rest/south/0',
		requestHash: 'paid',
		version: sha256Sync(itemVariantVersionInput(record, 'head'))
	};
	record.itemVariations = {
		looks: { id: 'looks', plan, finishes: {} }
	} as unknown as StoredProject['itemVariations'];
	await db.put('projects', record.id, record);
	const edit = async (change: (rec: StoredProject) => void) => {
		const saved = await db.update<StoredProject>('projects', record.id, (rec) => {
			change(rec!);
			return rec!;
		});
		const batch = saved.itemVariations!.looks;
		expect(batch.plan.version).toBe(
			sha256Sync(itemVariantVersionInput({ ...saved, ...batch.directionSource }, 'head'))
		);
		return batch;
	};
	const cells = (rec: StoredProject) => rec.manifest.items[0].layers[0].cells!;
	const frame = { cell: 0, ms: 100 };

	const added = await edit((rec) => {
		rec.manifest.rig.animations.push({ id: 'walk', cells: 2, frames: [frame], loop: true });
		cells(rec).walk = { south: [drawn, drawn] };
		// A State in another pose.
		rec.manifest.rig.animations.push({ id: 'kneel', cells: 1, frames: [frame], loop: true });
		cells(rec).kneel = { south: [`sha256:${'0'.repeat(64)}`] };
		rec.skeletons = { 'walk/south/0': { NOSE: { x: 1, y: 1, z: 0 } } };
	});
	expect(added.directionSource).toBeUndefined();
	expect(added.plan.version).not.toBe(plan.version);
	const removed = await edit((rec) => {
		rec.manifest.rig.animations.splice(-2);
		delete cells(rec).walk;
		delete cells(rec).kneel;
		delete rec.skeletons;
	});
	expect(removed).toEqual(record.itemVariations!.looks);

	// A category edit can be edited back, so it neither pins nor refreshes the looks.
	await db.update<StoredProject>('projects', record.id, (rec) => {
		rec!.manifest.slots.find(({ id }) => id === 'head')!.z++;
		return rec!;
	});
	expect((await db.get<StoredProject>('projects', record.id))!.itemVariations).toEqual(
		record.itemVariations
	);
	await db.put('projects', record.id, record);

	// A still frame the looks may have used: they keep the body they were made on.
	const standing = await edit((rec) => void delete cells(rec).rest.south);
	expect(standing.directionSource?.manifest.rig).toEqual(manifest.rig);
});
