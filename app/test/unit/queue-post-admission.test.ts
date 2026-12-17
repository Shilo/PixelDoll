import { afterEach, expect, test } from 'vitest';
import { Queue, setPostAdmission, type JobRec } from '../../src/lib/pixellab/queue.ts';

function memoryQueue(records: Map<string, JobRec>) {
	return new Queue({
		all: async () => [...records.values()].map((record) => structuredClone(record)),
		put: async (id, record) => void records.set(id, structuredClone(record)),
		putBlob: async () => 'input',
		getBlob: async () => undefined,
		locks: null,
		online: () => true,
		now: () => 1000
	});
}

const post = { method: 'POST' as const, path: '/create-character-v3', body: { seed: 1 } };

afterEach(() => setPostAdmission(undefined));

test('a refused admission records no request, and an accepted one waits for the answer', async () => {
	const records = new Map<string, JobRec>();
	const queue = memoryQueue(records);

	setPostAdmission(async () => {
		throw new Error('refused');
	});
	await expect(queue.enqueue(post)).rejects.toThrow('refused');
	expect(records.size).toBe(0);

	let admit!: () => void;
	setPostAdmission(() => new Promise<void>((resolve) => (admit = resolve)));
	const waiting = queue.enqueue(post);
	await new Promise((resolve) => setTimeout(resolve, 10));
	expect(records.size).toBe(0);
	admit();
	expect((await waiting).state).toBe('queued');
	expect(records.size).toBe(1);
});

test('reads never wait for the admission', async () => {
	const records = new Map<string, JobRec>();
	setPostAdmission(() => new Promise<void>(() => {}));
	const record = await memoryQueue(records).enqueue({ method: 'GET', path: '/balance' });
	expect(record.state).toBe('queued');
});
