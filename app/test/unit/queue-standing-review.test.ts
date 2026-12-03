import { expect, test } from 'vitest';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { bodyMoveReviewBinding } from '../../src/lib/frames/body-move-input.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { Queue, queueErrorParts, type Deps, type JobRec } from '../../src/lib/pixellab/queue.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { cellHash, DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import {
	ITEM_STANDING_REVIEW_CHANGED,
	ITEM_STANDING_REVIEW_KEY,
	standingReviewBinding,
	standingReviewStamp,
	STANDING_REVIEW_CHANGED,
	type EquipmentStandingReview
} from '../../src/lib/rig/standing-review.ts';
import { editStandingJoint } from '../../src/lib/rig/standing-correction.ts';
import {
	applyStandingRevision,
	prepareStandingRevision
} from '../../src/lib/rig/standing-revision.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { accountBalance } from './account-fixture.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const request = { method: 'POST' as const, path: '/animate-with-skeleton-v3', body: { seed: 17 } };
const key = 'synthetic-key';

async function fixture() {
	const { manifest } = await equipmentFixture();
	const image = manifest.items[0].layers[0].cells!.rest.south![0]!;
	const project: StoredProject = { id: 'rig-hero', manifest, origin: 'studio', savedAt: '' };
	const rest = { image, keypoints: LABELS.map((label) => ({ label, x: 0.3, y: 0.5 })) };
	manifest.rig.rest = { south: rest };
	const hold: {
		afterMarkStarted?: () => void;
		failProjectRead?: boolean;
	} = {};
	const records = new Map<string, JobRec>();
	const calls: string[] = [];
	const markers: string[] = [];
	const deps: Partial<Deps> = {
		locks: null,
		online: () => true,
		put: async (id, record) => {
			records.set(id, structuredClone(record));
			if (record.state === 'submitting' && record.requestStarted) {
				markers.push(id);
				hold.afterMarkStarted?.();
			}
		},
		get: async (id) => structuredClone(records.get(id)),
		all: async () => [...records.values()].map((record) => structuredClone(record)),
		getStandingProject: async () => {
			if (hold.failProjectRead) throw new Error('Stored project temporarily unavailable');
			return structuredClone(project);
		},
		api: async <T>(_key: string, _method: string, path: string) => {
			calls.push(path);
			if (path === '/balance') return accountBalance as T;
			if (path === request.path) return { background_job_id: 'accepted' } as T;
			return { id: 'accepted', status: 'processing' } as T;
		}
	};
	const make = (knownPlan = true) => {
		const queue = new Queue(deps);
		queue.setKey(key);
		if (knownPlan) queue.setBalance(accountBalance, key);
		return queue;
	};
	const revise = () => {
		const input = {
			rig: manifest.rig,
			image,
			target: { projectId: project.id, direction: 'south' as const }
		};
		const draft = prepareStandingRevision(input)!;
		const correction = editStandingJoint(input.rig, draft.correction, 'NOSE', { x: 0.4 })!;
		const revision = applyStandingRevision(input, { ...draft, correction }, 'new-head');
		if (revision.status !== 'applied') throw new Error('Expected a Standing revision');
		project.standingRevisions = { south: revision.revision };
	};
	const enqueue = (queue = make()) =>
		queue.enqueue(request, {
			tag: 'studio-rig',
			standingReview: standingReviewBinding(project, 'south')!
		});
	return { project, manifest, rest, hold, records, calls, markers, make, enqueue, revise };
}

test.each(['project', 'facing', 'image', 'measurement', 'revision'] as const)(
	'a restored Move with a changed Standing %s requires review before any PixelLab call',
	async (changed) => {
		const f = await fixture();
		const queued = await f.enqueue();
		expect(f.records.get(queued.id)?.standingReview).toEqual(
			standingReviewBinding(f.project, 'south')
		);
		if (changed === 'project') f.project.id = 'different-project';
		if (changed === 'facing') f.manifest.rig.directions = [{ id: 'east' }];
		if (changed === 'image') f.rest.image = 'sha256:different';
		if (changed === 'measurement') f.rest.keypoints[0].x = 0.5;
		if (changed === 'revision') f.revise();

		const restored = f.make(changed === 'revision');
		await restored.load();
		await restored.tick();
		expect(f.calls).toEqual([]);
		expect(f.markers).toEqual([]);
		expect(f.records.get(queued.id)).toMatchObject({
			state: 'failed',
			requestStarted: false,
			attempts: 0,
			error: STANDING_REVIEW_CHANGED
		});
	}
);

test('a Standing edit during the final marker write stops a Move before HTTP', async () => {
	const f = await fixture();
	const queue = f.make();
	const queued = await f.enqueue(queue);
	f.hold.afterMarkStarted = f.revise;
	await queue.tick();
	expect(f.markers).toEqual([queued.id]);
	expect(f.calls).toEqual([]);
	expect(f.records.get(queued.id)).toMatchObject({
		state: 'failed',
		requestStarted: false,
		attempts: 0,
		error: STANDING_REVIEW_CHANGED
	});
});

test('a project read failure during submission holds the Move for storage recovery', async () => {
	const f = await fixture();
	const queue = f.make();
	const queued = await f.enqueue(queue);
	f.hold.afterMarkStarted = () => {
		f.hold.failProjectRead = true;
	};
	await queue.tick();
	expect(f.calls).toEqual([]);
	expect(queue.snapshot().paused).toBe('storage');
	expect(f.records.get(queued.id)).toMatchObject({
		state: 'queued',
		requestStarted: false,
		attempts: 0
	});
	f.hold.afterMarkStarted = undefined;
	f.hold.failProjectRead = false;
	await queue.tick();
	expect(f.calls).toEqual([request.path]);
	expect(f.records.get(queued.id)?.state).toBe('running');
});

test('a Move can send from an unchanged import without provider joints', async () => {
	const f = await fixture();
	delete f.manifest.rig.rest;
	const cells = f.manifest.items[0].layers[0].cells!;
	cells[DEFAULT_MOVE] = { south: [f.rest.image] };
	const queued = await f.enqueue();
	const restored = f.make();
	await restored.load();
	await restored.tick();
	expect(f.calls).toEqual([request.path]);
	expect(f.records.get(queued.id)?.jobs[0]?.id).toBe('accepted');
});

test('an accepted bound Move polls after Standing changes and an explicit input can still submit', async () => {
	const f = await fixture();
	const queue = f.make();
	const queued = await f.enqueue(queue);
	await queue.tick();
	f.revise();
	const restored = f.make();
	await restored.load();
	const explicit = await restored.enqueue(
		{ ...request, body: { seed: 18 } },
		{ tag: 'studio-rig' }
	);
	expect(explicit.standingReview).toBeUndefined();
	await restored.tick();
	expect(f.records.get(queued.id)?.jobs[0]?.id).toBe('accepted');
	expect(f.calls.filter((path) => path === request.path)).toHaveLength(2);
	expect(f.calls).toContain('/background-jobs/accepted');
});

const dressRequest = { method: 'POST' as const, path: '/edit-animation-v2', body: { seed: 19 } };

async function equipmentReviewFixture() {
	const f = await fixture();
	const { rig, items } = f.manifest;
	rig.directions.push({ id: 'east' }, { id: 'north' });
	const measured = structuredClone(f.rest.keypoints);
	const standing = rig.animations[0];
	items[0].layers[0].cells!.rest.east = [f.rest.image];
	standing.sources = {
		east: { route: 'import', reference: f.rest.image, measured: [measured], provenance: [] }
	};
	rig.rest!.north = structuredClone(f.rest);
	const south = standingReviewStamp(f.project, 'south', standing.id)!;
	const east = standingReviewStamp(f.project, 'east', standing.id)!;
	const review: EquipmentStandingReview = {
		kind: 'equipment',
		projectId: f.project.id,
		standing: standing.id,
		facings: { south, east }
	};
	const enqueue = (queue = f.make(), standingReview = review) =>
		queue.enqueue(dressRequest, { tag: 'm3', standingReview });
	return { ...f, review, enqueue, measured };
}

test.each(['restored queue', 'final marker'] as const)(
	'a changed second equipment facing stops dispatch at the %s',
	async (when) => {
		const f = await equipmentReviewFixture();
		const queue = f.make();
		const queued = await f.enqueue(queue);
		expect(f.review.facings.east).toMatchObject({
			image: f.rest.image,
			measurement: expect.stringContaining('NOSE'),
			revisionId: null
		});
		expect(f.records.get(queued.id)?.standingReview).toEqual(f.review);
		const edit = () => {
			f.measured[0].x = 0.6;
		};
		if (when === 'restored queue') {
			edit();
			const restored = f.make(false);
			await restored.load();
			await restored.tick();
		} else {
			f.hold.afterMarkStarted = edit;
			await queue.tick();
		}
		expect(f.calls).toEqual([]);
		expect(f.markers).toEqual(when === 'final marker' ? [queued.id] : []);
		const failed = f.records.get(queued.id)!;
		expect(failed).toMatchObject({
			state: 'failed',
			requestStarted: false,
			attempts: 0,
			error: ITEM_STANDING_REVIEW_CHANGED
		});
		expect(queueErrorParts(failed)).toEqual([
			expect.objectContaining({ key: ITEM_STANDING_REVIEW_KEY })
		]);
	}
);

test('restored equipment reuses its exact queued approval and ignores unrelated facings', async () => {
	const f = await equipmentReviewFixture();
	const queued = await f.enqueue();
	const restored = f.make();
	await restored.load();
	await expect(f.enqueue(restored)).resolves.toMatchObject({ id: queued.id });
	await expect(
		f.enqueue(restored, { ...f.review, facings: { south: f.review.facings.south } })
	).rejects.toMatchObject({ translation: { key: ITEM_STANDING_REVIEW_KEY } });
	f.manifest.rig.rest!.north!.keypoints[0].x = 0.5;
	await restored.tick();
	expect(f.calls).toEqual([dressRequest.path]);
});

test('equipment cannot attach a new approval to legacy queued work but can reuse its completed receipt', async () => {
	const f = await equipmentReviewFixture();
	const queue = f.make();
	const legacy = await queue.enqueue(dressRequest, { tag: 'm3' });
	f.measured[0].x = 0.6;
	const restored = f.make();
	await restored.load();
	await expect(f.enqueue(restored)).rejects.toMatchObject({
		translation: { key: ITEM_STANDING_REVIEW_KEY }
	});
	await restored.tick();
	expect(f.calls).toEqual([dressRequest.path]);
	const afterCompletion = f.make();
	await afterCompletion.load();
	await expect(f.enqueue(afterCompletion)).resolves.toMatchObject({ id: legacy.id, state: 'done' });
	expect(f.calls).toEqual([dressRequest.path]);
});

test('a selected-frame Move requires fresh review after its pixels return to the original hash', async () => {
	const f = await fixture();
	const { images } = await equipmentFixture();
	const { manifest } = f;
	const before = structuredClone(images.get(f.rest.image)!);
	before.data[(50 * 64 + 20) * 4]--;
	const image = await cellHash(before);
	images.set(image, before);
	const after = structuredClone(before);
	after.data[(50 * 64 + 20) * 4]--;
	const target = { clip: 'walk', direction: 'south', cell: 0 } as const;
	manifest.items[0].layers[0].cells!.walk = { south: [image] };
	manifest.rig.animations.push({
		id: target.clip,
		cells: 1,
		frames: [{ cell: 0, ms: 100 }],
		loop: true,
		sources: {
			south: { route: 'import', reference: image, measured: [f.rest.keypoints], provenance: [] }
		}
	});
	const project = { manifest, images };
	const first = await applyBodyEdit(
		project,
		(await planBodyEdit(project, target, before, after))!,
		'body-edit'
	);
	const edited = { manifest: first.manifest, images: new Map([...images, ...first.images]) };
	const second = await applyBodyEdit(
		edited,
		(await planBodyEdit(edited, target, after, before))!,
		'body-revert-pixels',
		first.bodyFitting
	);
	const review = bodyMoveReviewBinding(f.project, target, 'south')!;
	expect(review.view).toEqual({ image, keypoints: f.rest.keypoints });
	const queue = f.make();
	const queued = await queue.enqueue(request, { tag: 'studio-rig', standingReview: review });
	f.hold.afterMarkStarted = () => {
		f.project.manifest = second.manifest;
		f.project.bodyFitting = second.bodyFitting;
	};
	await queue.tick();

	expect(f.markers).toEqual([queued.id]);
	expect(f.calls).toEqual([]);
	expect(f.records.get(queued.id)).toMatchObject({
		state: 'failed',
		attempts: 0,
		requestStarted: false,
		error: 'The selected starting frame changed. Nothing was sent.'
	});
	expect(bodyMoveReviewBinding(f.project, target, 'south')?.view).toEqual({
		image,
		keypoints: [],
		guideInvalidated: true
	});
	expect(second.manifest.rig.animations[1].sources?.south?.measured).toEqual([f.rest.keypoints]);
});
