import { expect, test } from 'vitest';
import { Queue, type Deps, type JobRec } from '../../src/lib/pixellab/queue.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import {
	standingReviewBinding,
	STANDING_REVIEW_CHANGED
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
