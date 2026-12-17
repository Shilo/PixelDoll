import { afterEach, expect, test, vi } from 'vitest';
import { makeImg, bytesToBase64, type Img } from '../../src/lib/image/png.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { sha256, stableStringify } from '../../src/lib/image/hash.ts';

const controls = vi.hoisted(() => ({
	approved: '',
	approvedHash: '',
	job: undefined as unknown,
	blobs: new Map<string, Blob>(),
	receipts: new Map<string, string>(),
	get: vi.fn(),
	dispatch: vi.fn(),
	export: vi.fn()
}));
// The unsigned synthetic packet alone substitutes for the reviewed pin. All actual image hashes stay real.
vi.mock('../../src/lib/image/hash.ts', async (original) => {
	const real = await original<typeof import('../../src/lib/image/hash.ts')>();
	return {
		...real,
		sha256: (data: Uint8Array | ArrayBuffer | string) =>
			typeof data === 'string' && data === controls.approved
				? Promise.resolve(controls.approvedHash)
				: real.sha256(data)
	};
});
vi.mock('../../src/lib/store/db.ts', () => ({
	get: (...args: unknown[]) => {
		controls.get(...args);
		return Promise.resolve(controls.job);
	},
	getBlob: async (sha: string) => controls.blobs.get(sha)
}));
vi.mock('../../src/ui/motion-lab/fixed-inpaint.ts', () => ({
	dispatchFixedInpaint: (...args: unknown[]) => controls.dispatch(...args),
	readFixedInpaint: (key: string) => JSON.parse(controls.receipts.get(key) ?? 'null'),
	exportFixedInpaint: (key: string) => controls.export(key)
}));
import {
	DISARM_KEY,
	DISARM_PACKET_SHA256,
	COMPLETION_DISARM_KEY,
	COMPLETION_DISARM_PACKET_SHA256,
	readDisarm,
	readCompletionDisarm,
	exportCompletionDisarm,
	parseDisarmPacket,
	submitDisarm,
	type DisarmPacket
} from '../../src/ui/motion-lab/weapon-aware.ts';

afterEach(() => {
	controls.approved = '';
	controls.approvedHash = '';
	controls.job = undefined;
	controls.blobs.clear();
	controls.receipts.clear();
	controls.get.mockClear();
	controls.dispatch.mockReset();
	controls.export.mockReset();
});
function put(grid: Img, cell: Img, index: number, cols: number) {
	for (let y = 0; y < cell.h; y++)
		grid.data.set(
			cell.data.subarray(y * cell.w * 4, (y + 1) * cell.w * 4),
			((Math.floor(index / cols) * cell.h + y) * grid.w + (index % cols) * cell.w) * 4
		);
}
function black() {
	const image = makeImg(144, 144);
	for (let p = 0; p < 144 * 144; p++) image.data[p * 4 + 3] = 255;
	return image;
}
function white(image: Img, x: number, y: number) {
	image.data.set([255, 255, 255, 255], (y * image.w + x) * 4);
}
const base64 = async (image: Img) => bytesToBase64(await encodePngBytes(image));
async function fixture(seed: 732 | 735 = 732) {
	const indices = seed === 735 ? [0, 2, 5, 7] : [1, 3, 4, 6],
		pin = seed === 735 ? COMPLETION_DISARM_PACKET_SHA256 : DISARM_PACKET_SHA256;
	const source = makeImg(432, 288),
		original = makeImg(432, 288),
		grid = makeImg(288, 288),
		globalMask = makeImg(288, 288),
		frames: DisarmPacket['frames'] = [],
		rawFrames: Img[] = [],
		derived: Img[] = [],
		masks: { weapon: Img; body: Img; unknown: Img; edit: Img }[] = [];
	for (const [i, index] of indices.entries()) {
		const raw = makeImg(144, 144),
			cleanup: DisarmPacket['frames'][number]['cleanup'] = [];
		for (let y = 40; y < 110; y++)
			for (let x = 50; x < 75; x++) raw.data.set([0, 100 + i * 20, 0, 255], (y * 144 + x) * 4);
		put(original, raw, i, 3);
		for (let y = 50; y < 95; y++)
			for (let x = 80; x < 83; x++) raw.data.set([100, 60, 20, 255], (y * 144 + x) * 4);
		raw.data.set([40, 30, 20, 255], (75 * 144 + 78) * 4);
		if (seed === 735) {
			const count = [27, 1, 114, 2][i];
			for (let n = 0; n < count; n++) {
				const x = 5 + (n % 20),
					y = 5 + Math.floor(n / 20),
					from = index === 2 ? [255, 255, 255, 255] : [5, 60, 5, 255];
				raw.data.set(from, (y * 144 + x) * 4);
				cleanup.push({
					x,
					y,
					from,
					to: [0, 0, 0, 0],
					reason: 'Synthetic independently reviewed artifact.'
				});
			}
			if (index === 2)
				for (let y = 30; y < 34; y++)
					for (let x = 90; x < 95; x++) raw.data.set([0, 180, 0, 255], (y * 144 + x) * 4);
		} else if (index === 1 || index === 4) {
			const [x, y] = index === 1 ? [63, 55] : [68, 101];
			white(raw, x, y);
			cleanup.push({
				x,
				y,
				from: [255, 255, 255, 255],
				to: [0, 0, 0, 0],
				reason: 'Synthetic documented white speck.'
			});
		}
		const image = structuredClone(raw);
		for (const c of cleanup) image.data.set(c.to, (c.y * 144 + c.x) * 4);
		const weapon = black(),
			body = black(),
			unknown = black(),
			edit = black();
		for (let p = 0; p < 144 * 144; p++)
			if (image.data[p * 4 + 3]) {
				const x = p % 144,
					y = (p / 144) | 0;
				if (x >= 80 && x < 83) {
					white(weapon, x, y);
					white(edit, x, y);
				} else if (x === 78) {
					white(unknown, x, y);
					white(edit, x, y);
				} else white(body, x, y);
			}
		const bytes = await encodePngBytes(image);
		frames.push({
			index,
			png: bytesToBase64(bytes),
			sha256: await sha256(bytes),
			rgbaSha256: await sha256(new Uint8Array(image.data)),
			rawRgbaSha256: await sha256(new Uint8Array(raw.data)),
			weaponMask: await base64(weapon),
			bodyMask: await base64(body),
			unknownMask: await base64(unknown),
			editMask: await base64(edit),
			cleanup,
			grip: { x: 79.5, y: 60.5 }
		});
		put(source, raw, i, 3);
		put(grid, image, i, 2);
		put(globalMask, edit, i, 2);
		rawFrames.push(raw);
		derived.push(image);
		masks.push({ weapon, body, unknown, edit });
	}
	const sourceBytes = await encodePngBytes(source),
		originalBytes = await encodePngBytes(original),
		originalHash = await sha256(originalBytes),
		gridBytes = await encodePngBytes(grid),
		maskBytes = await encodePngBytes(globalMask),
		sourceHash = await sha256(sourceBytes);
	const packet: DisarmPacket = {
		version: 1,
		kind: 'weapon-aware-disarm',
		cell: 144,
		cols: 2,
		indices,
		frames,
		sourceJobId: 'synthetic-source-receipt',
		sourceRequestHash: 'a'.repeat(64),
		sourceGridSha256: sourceHash,
		gridSha256: await sha256(gridBytes),
		maskSha256: await sha256(maskBytes),
		canonicalHash: pin,
		request: {
			description: 'Synthetic fixed source disarm.',
			seed,
			no_background: true,
			inpainting_image: {
				image: { type: 'base64', base64: bytesToBase64(gridBytes) },
				size: { width: 288, height: 288 }
			},
			mask_image: {
				image: { type: 'base64', base64: bytesToBase64(maskBytes) },
				size: { width: 288, height: 288 }
			}
		}
	};
	controls.job = {
		id: packet.sourceJobId,
		state: 'done',
		requestHash: packet.sourceRequestHash,
		params: { inpainting_image: { image: { $blob: originalHash } } },
		inputs: [originalHash],
		jobs: [{ results: [{ sha: sourceHash, label: '0' }] }]
	};
	controls.blobs.set(sourceHash, new Blob([sourceBytes as Uint8Array<ArrayBuffer>]));
	controls.blobs.set(originalHash, new Blob([originalBytes as Uint8Array<ArrayBuffer>]));
	controls.dispatch.mockResolvedValue({
		version: 1,
		packet,
		callId: 'synthetic-new-disarm-call',
		jobId: 'synthetic-disarm-receipt'
	});
	const review = () => {
		controls.approved = stableStringify({ ...packet, canonicalHash: undefined });
		controls.approvedHash = pin;
	};
	review();
	return { packet, original, originalHash, derived };
}
function noDispatch() {
	expect(controls.dispatch).not.toHaveBeenCalled();
}

test('verified source, exactly documented cleanup and protected disjoint masks dispatch one fixed 25-unit equipment probe', async () => {
	const { packet } = await fixture();
	const before = structuredClone(packet);
	await submitDisarm(packet);
	expect(controls.get).toHaveBeenCalledWith('jobs', packet.sourceJobId);
	expect(controls.dispatch).toHaveBeenCalledExactlyOnceWith(
		{ key: DISARM_KEY, label: 'Weapon-aware source disarm, east frames 1/3/4/6', units: 25 },
		packet,
		packet.request
	);
	expect(packet).toEqual(before);
});

test.each(['hash-field', 'prompt'] as const)(
	'tampered %s is rejected before source database reads or dispatch',
	async (mode) => {
		const { packet } = await fixture();
		if (mode === 'hash-field') packet.canonicalHash = 'b'.repeat(64);
		if (mode === 'prompt') packet.request.description += ' Unreviewed change.';
		await expect(submitDisarm(packet)).rejects.toThrow('differs from the reviewed packet');
		expect(controls.get).not.toHaveBeenCalled();
		noDispatch();
	}
);

test.each(['missing', 'running', 'failed', 'wrong-request', 'wrong-result'] as const)(
	'a %s source receipt cannot authorize disarm',
	async (mode) => {
		const { packet } = await fixture(),
			job = controls.job as {
				state: string;
				requestHash: string;
				jobs: { results: { sha: string }[] }[];
			};
		if (mode === 'missing') controls.job = undefined;
		else if (mode === 'wrong-request') job.requestHash = 'b'.repeat(64);
		else if (mode === 'wrong-result') job.jobs[0].results[0].sha = 'c'.repeat(64);
		else job.state = mode;
		await expect(submitDisarm(packet)).rejects.toThrow('exact completed armed source receipt');
		noDispatch();
	}
);

test('missing source bytes and changed provider PNG bytes are rejected', async () => {
	const { packet } = await fixture();
	controls.blobs.clear();
	await expect(submitDisarm(packet)).rejects.toThrow('source grid is missing');
	controls.blobs.set(
		packet.sourceGridSha256,
		new Blob([(await encodePngBytes(makeImg(432, 288))) as Uint8Array<ArrayBuffer>])
	);
	await expect(submitDisarm(packet)).rejects.toThrow('armed source PNG hash changed');
	noDispatch();
});

test('the fixed frame selection and declared grid dimensions reject invalid packets before source reads', async () => {
	const { packet } = await fixture();
	packet.indices = [0, 1, 2, 3];
	expect(() => parseDisarmPacket(packet)).toThrow('fixed four-frame');
	packet.indices = [1, 3, 4, 6];
	packet.request.mask_image.size.width = 432;
	await expect(submitDisarm(packet)).rejects.toThrow('bounded 288 by 288');
	expect(controls.get).not.toHaveBeenCalled();
	noDispatch();
});

test('735 verifies the complete144-pixel ledger against original transparency while preserving an adopted20-pixel raised fist', async () => {
	const { packet, derived, original } = await fixture(735),
		before = structuredClone(packet);
	expect(packet.frames.map((f) => f.cleanup.length)).toEqual([27, 1, 114, 2]);
	for (let y = 30; y < 34; y++)
		for (let x = 90; x < 95; x++) {
			expect(derived[1].data[(y * 144 + x) * 4 + 3]).toBe(255);
			expect(original.data[(y * 432 + x + 144) * 4 + 3]).toBe(0);
		}
	await submitDisarm(packet);
	expect(controls.dispatch).toHaveBeenCalledExactlyOnceWith(
		{
			key: COMPLETION_DISARM_KEY,
			label: 'Reviewed completion-source disarm, east frames 0/2/5/7',
			units: 25
		},
		packet,
		packet.request
	);
	expect(packet).toEqual(before);
});

test('the completion receipt and export key remain separate from original disarm and swap history', async () => {
	const { packet } = await fixture(735),
		old = JSON.stringify({
			version: 1,
			packet: { request: { seed: 732 } },
			callId: 'old-disarm',
			jobId: 'old-disarm-job',
			error: 'Historical failure.'
		}),
		swapKey = 'pixeldoll.motionPilot.weaponSwap.2026-11-02',
		oldSwap = 'retained original swap bytes';
	controls.receipts.set(DISARM_KEY, old);
	controls.receipts.set(swapKey, oldSwap);
	controls.dispatch.mockImplementation(async (profile: { key: string }, value: DisarmPacket) => {
		const row = { version: 1, packet: value, callId: 'completion-call', jobId: 'completion-job' };
		controls.receipts.set(profile.key, JSON.stringify(row));
		return row;
	});
	await submitDisarm(packet);
	expect(readCompletionDisarm()?.jobId).toBe('completion-job');
	expect(readDisarm()?.jobId).toBe('old-disarm-job');
	expect(controls.receipts.get(DISARM_KEY)).toBe(old);
	expect(controls.receipts.get(swapKey)).toBe(oldSwap);
	await exportCompletionDisarm();
	expect(controls.export).toHaveBeenCalledExactlyOnceWith(COMPLETION_DISARM_KEY);
});

test.each(['seed', 'indices', 'pin', 'unsigned-pin'] as const)(
	'735 %s cannot select or impersonate the original disarm profile',
	async (mode) => {
		const { packet } = await fixture(735);
		if (mode === 'seed') packet.request.seed = 732;
		if (mode === 'indices') packet.indices = [1, 3, 4, 6];
		if (mode === 'pin') packet.canonicalHash = DISARM_PACKET_SHA256;
		if (mode === 'unsigned-pin') controls.approvedHash = DISARM_PACKET_SHA256;
		await expect(submitDisarm(packet)).rejects.toThrow(
			mode === 'seed' || mode === 'indices'
				? 'fixed four-frame'
				: 'differs from the reviewed packet'
		);
		expect(controls.get).not.toHaveBeenCalled();
		noDispatch();
	}
);

test.each(['reference', 'job-input', 'missing-blob', 'wrong-bytes'] as const)(
	'735 requires the actual original input %s from its source Queue record',
	async (mode) => {
		const { packet, originalHash } = await fixture(735),
			job = controls.job as {
				params: { inpainting_image: { image: { $blob?: string } } };
				inputs: string[];
			};
		if (mode === 'reference') delete job.params.inpainting_image.image.$blob;
		if (mode === 'job-input') job.inputs = [];
		if (mode === 'missing-blob') controls.blobs.delete(originalHash);
		if (mode === 'wrong-bytes')
			controls.blobs.set(
				originalHash,
				new Blob([(await encodePngBytes(makeImg(432, 288))) as Uint8Array<ArrayBuffer>])
			);
		await expect(submitDisarm(packet)).rejects.toThrow(
			mode === 'reference' || mode === 'job-input'
				? 'original input identity'
				: mode === 'missing-blob'
					? 'original input is missing'
					: 'original input hash changed'
		);
		noDispatch();
	}
);

test.each(['opaque', 'hidden-rgb'] as const)(
	'735 cannot erase an original %s pixel even when the replacement input blob hashes consistently',
	async (mode) => {
		const { packet, original } = await fixture(735),
			c = packet.frames[0].cleanup[0];
		original.data.set(mode === 'opaque' ? [10, 20, 30, 255] : [1, 0, 0, 0], (c.y * 432 + c.x) * 4);
		const bytes = await encodePngBytes(original),
			hash = await sha256(bytes),
			job = controls.job as {
				params: { inpainting_image: { image: { $blob: string } } };
				inputs: string[];
			};
		job.params.inpainting_image.image.$blob = hash;
		job.inputs = [hash];
		controls.blobs.set(hash, new Blob([bytes as Uint8Array<ArrayBuffer>]));
		await expect(submitDisarm(packet)).rejects.toThrow('overwrites original source pixels');
		noDispatch();
	}
);
